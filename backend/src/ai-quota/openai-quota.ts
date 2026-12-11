import { timed } from '../shared/performance-probe';
import { randomUUID } from 'node:crypto';
import type { OpenAiQuotaProfile } from './ai-config';

export type QuotaLane = 'interactive' | 'background';
export interface QuotaRequest {
  id: string;
  lane: QuotaLane;
  tokens: number;
  images: number;
  expires: number;
}
export interface QuotaState {
  version: 1;
  at: number;
  requests: number;
  tokens: number;
  images: number;
  burst: number;
  waiters: QuotaRequest[];
  blockedUntil?: number;
  observedLimits?: { requests?: number; tokens?: number; images?: number };
  holds?: { requests?: number; tokens?: number; images?: number };
}
export interface QuotaHeaders {
  requestsLimit?: number;
  tokensLimit?: number;
  imagesLimit?: number;
  requestsRemaining?: number;
  tokensRemaining?: number;
  imagesRemaining?: number;
  requestsReset?: number;
  tokensReset?: number;
  imagesReset?: number;
  blockedUntil?: number;
}
export interface QuotaStore {
  update<T>(
    key: string,
    work: (
      state: QuotaState | null,
      now: number,
    ) => { state: QuotaState; result: T },
  ): Promise<T>;
}
const limits = (
  p: OpenAiQuotaProfile,
  observed?: QuotaState['observedLimits'],
) => ({
  requests: Math.max(
    1,
    Math.floor(
      (Math.min(p.rpm, observed?.requests ?? p.rpm) *
        (100 - p.headroomPercent)) /
        100,
    ),
  ),
  tokens: Math.max(
    1,
    Math.floor(
      (Math.min(p.tpm, observed?.tokens ?? p.tpm) * (100 - p.headroomPercent)) /
        100,
    ),
  ),
  images: Math.max(
    1,
    Math.floor(
      (Math.min(p.ipm, observed?.images ?? p.ipm) * (100 - p.headroomPercent)) /
        100,
    ),
  ),
});
export function replenish(
  p: OpenAiQuotaProfile,
  old: QuotaState | null,
  now: number,
): QuotaState {
  const cap = limits(p, old?.observedLimits);
  if (!old) return { version: 1, at: now, ...cap, burst: 0, waiters: [] };
  if (
    old.version !== 1 ||
    ![old.at, old.requests, old.tokens, old.images, old.burst].every(
      Number.isFinite,
    ) ||
    !Array.isArray(old.waiters)
  )
    throw new Error('AI_QUOTA_STATE_INVALID');
  const elapsed = Math.max(0, now - old.at) / 60000;
  const state = {
    ...old,
    at: Math.max(now, old.at),
    waiters: old.waiters.filter((w) => w.expires > now),
    holds: { ...old.holds },
  };
  for (const key of ['requests', 'tokens', 'images'] as const) {
    const hold = state.holds?.[key];
    state[key] =
      hold && hold > now
        ? Math.min(state[key], cap[key])
        : Math.min(cap[key], state[key] + elapsed * cap[key]);
    if (hold && hold <= now) {
      state[key] = cap[key];
      delete state.holds?.[key];
    }
  }
  return state;
}
export function admitOpenAi(
  p: OpenAiQuotaProfile,
  old: QuotaState | null,
  now: number,
  request: QuotaRequest,
) {
  const state = replenish(p, old, now),
    cap = limits(p, state.observedLimits);
  if (request.tokens > cap.tokens || request.images > cap.images)
    throw new Error('AI_QUOTA_REQUEST_EXCEEDS_POOL');
  const waiting = state.waiters.find((w) => w.id === request.id);
  if (waiting) waiting.expires = request.expires;
  else state.waiters.push(request);
  const background = state.waiters.find((w) => w.lane === 'background');
  const interactive = state.waiters.find((w) => w.lane === 'interactive');
  // FIFO within each lane, 3:1 only under contention. Idle capacity is not partitioned.
  const selected =
    interactive && (!background || state.burst < 3) ? interactive : background;
  const waitMs = Math.ceil(
    Math.max(
      0,
      (state.blockedUntil || 0) - now,
      ((1 - state.requests) * 60000) / cap.requests,
      ((request.tokens - state.tokens) * 60000) / cap.tokens,
      ((request.images - state.images) * 60000) / cap.images,
      ...Object.entries(state.holds || {})
        .filter(
          ([key, value]) =>
            typeof value === 'number' &&
            (key !== 'images' || request.images > 0),
        )
        .map(([, value]) => value! - now),
    ),
  );
  if (selected?.id !== request.id || waitMs > 0)
    return { state, result: { admitted: false, waitMs: Math.max(25, waitMs) } };
  state.requests--;
  state.tokens -= request.tokens;
  state.images -= request.images;
  state.burst = request.lane === 'interactive' ? state.burst + 1 : 0;
  state.waiters = state.waiters.filter((w) => w.id !== request.id);
  return { state, result: { admitted: true, waitMs: 0 } };
}
export function applyHeaders(
  state: QuotaState,
  headers: QuotaHeaders,
  now: number,
): QuotaState {
  state.holds = { ...state.holds };
  state.observedLimits = { ...state.observedLimits };
  for (const [key, value] of [
    ['requests', headers.requestsLimit],
    ['tokens', headers.tokensLimit],
    ['images', headers.imagesLimit],
  ] as const)
    if (value !== undefined && value > 0)
      state.observedLimits[key] = Math.min(
        state.observedLimits[key] ?? Infinity,
        value,
      );
  for (const [key, remaining, reset] of [
    ['requests', headers.requestsRemaining, headers.requestsReset],
    ['tokens', headers.tokensRemaining, headers.tokensReset],
    ['images', headers.imagesRemaining, headers.imagesReset],
  ] as const) {
    if (remaining !== undefined)
      state[key] = Math.min(state[key], Math.max(0, remaining));
    // Do not refill a reported depleted bucket before the provider's reset.
    if (remaining === 0 && reset && reset > now)
      state.holds[key] = Math.max(state.holds[key] || 0, reset);
  }
  if (headers.blockedUntil)
    state.blockedUntil = Math.max(
      state.blockedUntil || 0,
      headers.blockedUntil,
    );
  return state;
}
export function durationMs(raw: string | null): number | undefined {
  if (!raw) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(raw)) return +raw * 1000;
  const parts = [...raw.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)];
  if (!parts.length || parts.map((p) => p[0]).join('') !== raw)
    return undefined;
  return parts.reduce(
    (sum, p) =>
      sum + +p[1] * ({ ms: 1, s: 1000, m: 60000, h: 3600000 }[p[2]] || 0),
    0,
  );
}
export function readOpenAiHeaders(
  headers: { get(name: string): string | null },
  now = Date.now(),
): QuotaHeaders {
  const number = (name: string) => {
    const raw = headers.get(name);
    return raw !== null &&
      raw.trim() !== '' &&
      Number.isFinite(+raw) &&
      +raw >= 0
      ? +raw
      : undefined;
  };
  const reset = (name: string) => {
    const delay = durationMs(headers.get(name));
    return delay === undefined ? undefined : now + delay;
  };
  const min = (...values: (number | undefined)[]) => {
    const finite = values.filter((v): v is number => v !== undefined);
    return finite.length ? Math.min(...finite) : undefined;
  };
  const max = (...values: (number | undefined)[]) => {
    const finite = values.filter((v): v is number => v !== undefined);
    return finite.length ? Math.max(...finite) : undefined;
  };
  const retry = headers.get('retry-after');
  const delay = durationMs(retry);
  return {
    requestsLimit: min(
      number('x-ratelimit-limit-requests'),
      number('x-ratelimit-limit-project-requests'),
    ),
    tokensLimit: min(
      number('x-ratelimit-limit-tokens'),
      number('x-ratelimit-limit-project-tokens'),
    ),
    imagesLimit: number('x-ratelimit-limit-images'),
    requestsRemaining: min(
      number('x-ratelimit-remaining-requests'),
      number('x-ratelimit-remaining-project-requests'),
    ),
    tokensRemaining: min(
      number('x-ratelimit-remaining-tokens'),
      number('x-ratelimit-remaining-project-tokens'),
    ),
    imagesRemaining: number('x-ratelimit-remaining-images'),
    requestsReset: max(
      reset('x-ratelimit-reset-requests'),
      reset('x-ratelimit-reset-project-requests'),
    ),
    tokensReset: max(
      reset('x-ratelimit-reset-tokens'),
      reset('x-ratelimit-reset-project-tokens'),
    ),
    imagesReset: reset('x-ratelimit-reset-images'),
    blockedUntil:
      delay !== undefined
        ? now + delay
        : retry && Number.isFinite(Date.parse(retry))
        ? Date.parse(retry)
        : undefined,
  };
}
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason || new Error('AI_QUOTA_ABORTED'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
export class OpenAiQuotaCoordinator {
  constructor(private readonly store: QuotaStore) {}
  async acquire(
    p: OpenAiQuotaProfile,
    tokens: number,
    images: number,
    lane: QuotaLane,
    signal?: AbortSignal,
  ) {
    const id = randomUUID(),
      key = 'openai-v1:' + p.group;
    let admitted = false;
    try {
      for (;;) {
        signal?.throwIfAborted();
        const result = await timed('quota.store', () =>
          this.store.update(key, (old, now) =>
            admitOpenAi(p, old, now, {
              id,
              lane,
              tokens,
              images,
              expires: now + 5000,
            }),
          ),
        );
        if (result.admitted) {
          admitted = true;
          return;
        }
        await timed('quota.wait', () =>
          pause(Math.min(result.waitMs, 500), signal),
        );
      }
    } finally {
      // A cancelled/crashed waiter must not hold the priority lane. TTL covers crashes.
      if (!admitted)
        await timed('quota.store', () =>
          this.store.update(key, (old, now) => {
            const state = replenish(p, old, now);
            state.waiters = state.waiters.filter((w) => w.id !== id);
            return { state, result: undefined };
          }),
        );
    }
  }
  async observe(
    p: OpenAiQuotaProfile,
    headers: QuotaHeaders | { get(name: string): string | null },
  ) {
    await timed('quota.observe', () =>
      this.store.update('openai-v1:' + p.group, (old, now) => ({
        state: applyHeaders(
          replenish(p, old, now),
          'get' in headers ? readOpenAiHeaders(headers, now) : headers,
          now,
        ),
        result: undefined,
      })),
    );
  }
}
