import { timed } from '../shared/performance-probe';
import { openAiProfile, positive } from './ai-config';
import type { OpenAiQuotaProfile } from './ai-config';
import type { QuotaLane } from './openai-quota';
import { OpenAiQuotaCoordinator } from './openai-quota';
import { runtimeQuotaStore } from './quota-mysql';

export class OpenAiAdmissionError extends Error {
  readonly unpaid = true;
  constructor(readonly code: string, readonly retryable: boolean) {
    super(code);
  }
}
export interface OpenAiAdmissionEstimate {
  inputTokens: number;
  images: number;
}
/** Conservative admission bounds, never billing. Text includes tools/history/schema. */
export function estimateOpenAiBody(
  body: Record<string, any>,
  estimate?: OpenAiAdmissionEstimate,
) {
  const output = Number(
    body.max_output_tokens ?? body.max_completion_tokens ?? body.max_tokens,
  );
  if (!Number.isSafeInteger(output) || output < 1)
    throw new Error('AI_QUOTA_MAX_OUTPUT_TOKENS_REQUIRED');
  const media = JSON.stringify(body.input ?? body.messages ?? []).match(
    /"(?:input_image|image_url|input_file|file)"/g,
  );
  if (media && !estimate) throw new Error('AI_QUOTA_MEDIA_ESTIMATE_REQUIRED');
  const withoutMedia = (value: any): any => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(withoutMedia);
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        ['file_data', 'image_url'].includes(key)
          ? '[media]'
          : withoutMedia(item),
      ]),
    );
  };
  const textBytes = Buffer.byteLength(
    JSON.stringify(withoutMedia(body)),
    'utf8',
  );
  // Supplied document estimates include historical prompt estimates. Adding actual text bytes
  // is intentionally conservative (some text counted twice) until paid calibration is authorized.
  const input = estimate ? estimate.inputTokens + textBytes : textBytes,
    images = estimate?.images ?? 0;
  if (
    !Number.isSafeInteger(input) ||
    input < 1 ||
    !Number.isSafeInteger(images) ||
    images < 0
  )
    throw new Error('AI_QUOTA_ESTIMATE_INVALID');
  return { tokens: Math.max(input, output), images };
}
/** One admission per HTTP attempt; no stream reads, retries, refunds from billed usage or fallback. */
export function createQuotaFetch(
  lane: QuotaLane,
  options: {
    fetch?: typeof fetch;
    /** Starts only after quota admission and source checks; includes response body reads. */
    requestTimeoutMs?: number;
    beforeSend?: () => Promise<void>;
    onStage?: (phase: 'quota.admitted' | 'provider.send') => void;
    mediaEstimate?: (
      body: Record<string, any>,
    ) => Promise<OpenAiAdmissionEstimate>;
    coordinator?: OpenAiQuotaCoordinator;
    estimate?: OpenAiAdmissionEstimate;
  } = {},
): typeof fetch {
  if (
    options.requestTimeoutMs !== undefined &&
    (!Number.isSafeInteger(options.requestTimeoutMs) ||
      options.requestTimeoutMs < 1)
  )
    throw new Error('AI_QUOTA_REQUEST_TIMEOUT_INVALID');
  return async (url, init) => {
    let body: Record<string, any>,
      profile: OpenAiQuotaProfile,
      coordinator: OpenAiQuotaCoordinator;
    try {
      const endpoint = new URL(
        typeof url === 'string' ? url : url instanceof URL ? url.href : url.url,
      );
      if (
        endpoint.origin !== 'https://api.openai.com' ||
        !['/v1/responses', '/v1/chat/completions'].includes(endpoint.pathname)
      )
        throw new Error('AI_QUOTA_UNSUPPORTED_ENDPOINT');
      if (typeof init?.body !== 'string')
        throw new Error('AI_QUOTA_JSON_BODY_REQUIRED');
      body = JSON.parse(init.body);
      // Explicit environment cap for auxiliary agent requests that omit a cap.
      if (
        body.max_output_tokens === undefined &&
        body.max_tokens === undefined &&
        body.max_completion_tokens === undefined
      )
        body[
          endpoint.pathname === '/v1/responses'
            ? 'max_output_tokens'
            : 'max_completion_tokens'
        ] = positive('AGENT_MAX_OUTPUT_TOKENS');
      profile = openAiProfile(body.model);
      const estimate = estimateOpenAiBody(
        body,
        options.estimate ?? (await options.mediaEstimate?.(body)),
      );
      coordinator =
        options.coordinator ?? new OpenAiQuotaCoordinator(runtimeQuotaStore());
      const signal = init?.signal ?? undefined;
      await coordinator.acquire(
        profile,
        estimate.tokens,
        estimate.images,
        lane,
        signal,
      );
      try { options.onStage?.('quota.admitted'); } catch { /* diagnostic only */ }
      await options.beforeSend?.();
      signal?.throwIfAborted();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unavailable';
      throw new OpenAiAdmissionError(
        message,
        !/AI_CONFIG|EXCEEDS_POOL|EMAIL_|AI_QUOTA_(?:UNSUPPORTED|JSON|MAX_OUTPUT|MEDIA|ESTIMATE|INLINE|PDF)/.test(
          message,
        ),
      );
    }
    // From this point a failure may be paid. Do not wrap it as an unpaid admission failure.
    try { options.onStage?.('provider.send'); } catch { /* diagnostic only */ }
    const response = await timed('provider.headers', () =>
      (options.fetch ?? globalThis.fetch)(url, {
        ...init,
        body: JSON.stringify(body),
        ...(options.requestTimeoutMs === undefined
          ? {}
          : {
              signal: (
                AbortSignal as typeof AbortSignal & {
                  any(signals: AbortSignal[]): AbortSignal;
                }
              ).any([
                AbortSignal.timeout(options.requestTimeoutMs),
                ...(init?.signal ? [init.signal] : []),
              ]),
            }),
      }),
    );
    try {
      await coordinator.observe(profile, response.headers);
    } catch {
      console.error('AI_QUOTA_HEADER_PERSIST_FAILED');
    }
    return response;
  };
}
