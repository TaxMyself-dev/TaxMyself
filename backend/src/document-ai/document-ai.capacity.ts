import {
  required,
  positive,
  modelId,
  openAiProfile,
} from '../ai-quota/ai-config';
import { AnalysisJob } from './document-ai.types';
export interface CapacityProfile {
  provider: string;
  model: string;
  key: string;
  concurrency: number;
  rpm: number;
  itpm: number;
  otpm: number;
  pdfPageTokens: number;
  imageTokens: number;
  maxOutputTokens: number;
  tpm?: number;
}
export interface CapacityState {
  at: number;
  requests: number;
  input: number;
  output: number;
  lastInteractiveTenant?: string;
  lastBulkTenant?: string;
  interactiveBurst?: number;
  blockedUntil?: number;
}
/** Explicit provider profiles; no legacy unscoped/default fallback. */
export function capacityProfile(
  env: NodeJS.ProcessEnv = process.env,
): CapacityProfile {
  const provider = required('DOCUMENT_AI_PROVIDER', env);
  if (env.DOCUMENT_AI_OPENAI_ONLY === 'true' && provider !== 'openai')
    throw new Error('AI_CONFIG_OPENAI_ONLY');
  if (!['anthropic', 'openai'].includes(provider))
    throw new Error(
      'AI_CONFIG_DOCUMENT_AI_PROVIDER: expected anthropic or openai',
    );
  const prefix = 'DOCUMENT_AI_' + provider.toUpperCase() + '_';
  const model = modelId(required(prefix + 'MODEL', env), prefix + 'MODEL');
  const key = required(prefix + 'LIMIT_GROUP', env);
  if (!/^[a-zA-Z0-9._:-]{1,90}$/.test(key))
    throw new Error('AI_CONFIG_LIMIT_GROUP: ' + prefix + 'LIMIT_GROUP');
  if (key.startsWith('openai-v1:') || key.startsWith('__'))
    throw new Error('AI_CONFIG_RESERVED_LIMIT_GROUP');
  const other =
    env[
      'DOCUMENT_AI_' +
        (provider === 'openai' ? 'ANTHROPIC' : 'OPENAI') +
        '_LIMIT_GROUP'
    ];
  if (other === key)
    throw new Error('AI_CONFIG_PROVIDER_LIMIT_GROUPS_MUST_DIFFER');
  const common = {
    provider,
    model,
    key,
    concurrency: positive('DOCUMENT_AI_MAX_CONCURRENCY', env),
    pdfPageTokens: positive(prefix + 'PDF_PAGE_TOKENS', env),
    imageTokens: positive(prefix + 'IMAGE_TOKENS', env),
    maxOutputTokens: positive(prefix + 'MAX_OUTPUT_TOKENS', env),
  };
  if (provider === 'openai') {
    const pool = openAiProfile(model, env);
    if (pool.group !== key)
      throw new Error('AI_CONFIG_OPENAI_LIMIT_GROUP_MISMATCH');
    return { ...common, rpm: pool.rpm, itpm: 0, otpm: 0, tpm: pool.tpm };
  }
  const raw = required(prefix + 'HEADROOM_PERCENT', env),
    headroom = Number(raw);
  if (
    !/^\d+$/.test(raw) ||
    !Number.isSafeInteger(headroom) ||
    headroom < 0 ||
    headroom >= 100
  )
    throw new Error('AI_CONFIG_HEADROOM_PERCENT');
  return {
    ...common,
    rpm: Math.max(
      1,
      Math.floor((positive(prefix + 'RPM', env) * (100 - headroom)) / 100),
    ),
    itpm: Math.max(
      1,
      Math.floor((positive(prefix + 'ITPM', env) * (100 - headroom)) / 100),
    ),
    otpm: Math.max(
      1,
      Math.floor((positive(prefix + 'OTPM', env) * (100 - headroom)) / 100),
    ),
  };
}
export function refill(
  p: CapacityProfile,
  old: CapacityState | null,
  now: number,
): CapacityState {
  if (!old) return { at: now, requests: p.rpm, input: p.itpm, output: p.otpm };
  if (
    ![old.at, old.requests, old.input, old.output, now].every(
      Number.isFinite,
    ) ||
    (old.blockedUntil !== undefined && !Number.isFinite(old.blockedUntil))
  )
    throw new Error('Invalid persisted document AI capacity');
  const minutes = Math.max(0, now - old.at) / 60000;
  return {
    ...old,
    at: Math.max(now, old.at),
    requests: Math.min(p.rpm, old.requests + minutes * p.rpm),
    input: Math.min(p.itpm, old.input + minutes * p.itpm),
    output: Math.min(p.otpm, old.output + minutes * p.otpm),
  };
}
export function reserve(
  p: CapacityProfile,
  state: CapacityState,
  input: number,
  output: number,
  now: number,
): { state: CapacityState; waitMs: number; oversized: boolean } {
  if (![input, output].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new Error('Invalid token estimate');
  const next = refill(p, state, now);
  // Shared OpenAI transport coordinates OCR and every other consumer across instances.
  if (p.provider === 'openai')
    return { state: next, waitMs: 0, oversized: false };
  if (input > p.itpm || output > p.otpm)
    return { state: next, waitMs: 0, oversized: true };
  const waitMs = Math.ceil(
    Math.max(
      0,
      (next.blockedUntil || 0) - now,
      ((1 - next.requests) * 60000) / p.rpm,
      ((input - next.input) * 60000) / p.itpm,
      ((output - next.output) * 60000) / p.otpm,
    ),
  );
  if (waitMs) return { state: next, waitMs, oversized: false };
  return {
    state: {
      ...next,
      requests: next.requests - 1,
      input: next.input - input,
      output: next.output - output,
    },
    waitMs: 0,
    oversized: false,
  };
}
const tenant = (j: AnalysisJob) => j.owner + '\0' + j.business;
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Work-conserving 3:1 interactive/bulk lanes, round-robin across tenants in each lane. */
export function chooseJob(
  heads: AnalysisJob[],
  state: CapacityState,
): { job: AnalysisJob | null; state: CapacityState } {
  if (!heads.length) return { job: null, state };
  const interactive = heads.filter((j) => !!j.interactive),
    bulk = heads.filter((j) => !j.interactive);
  const lane =
    interactive.length && (!bulk.length || (state.interactiveBurst || 0) < 3)
      ? interactive
      : bulk;
  const last =
    lane === interactive ? state.lastInteractiveTenant : state.lastBulkTenant;
  const sorted = [...lane].sort(
    (a, b) => compare(tenant(a), tenant(b)) || a.sequence - b.sequence,
  );
  const job =
    sorted.find((j) => !last || compare(tenant(j), last) > 0) || sorted[0];
  return {
    job,
    state:
      lane === interactive
        ? {
            ...state,
            lastInteractiveTenant: tenant(job),
            interactiveBurst: (state.interactiveBurst || 0) + 1,
          }
        : { ...state, lastBulkTenant: tenant(job), interactiveBurst: 0 },
  };
}
