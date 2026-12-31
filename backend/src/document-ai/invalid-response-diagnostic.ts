import type { AnalysisJob, AnalysisOutcome } from './document-ai.types';

// Provider errors can include arbitrary text. Never forward unknown codes or raw evidence.
const knownCodes = new Set([
  'OUTPUT_LIMIT', 'PROVIDER_REFUSAL', 'EARLY_STOP', 'EMPTY_OUTPUT', 'INVALID_JSON', 'INVALID_SHAPE',
  'DOCUMENT_ANALYSIS_CONFLICTING_MEDIA', 'DOCUMENT_ANALYSIS_CONFLICTING_REASON',
  'DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED', 'DOCUMENT_ANALYSIS_INCOMPLETE_VAT_SPLIT',
  'DOCUMENT_ANALYSIS_INVALID', 'DOCUMENT_ANALYSIS_INVALID_AMOUNT',
  'DOCUMENT_ANALYSIS_INVALID_CATALOG', 'DOCUMENT_ANALYSIS_INVALID_DATE',
  'DOCUMENT_ANALYSIS_INVALID_ENVELOPE', 'DOCUMENT_ANALYSIS_UNCERTAIN',
  'DOCUMENT_ANALYSIS_VAT_MISMATCH',
  'DOCUMENT_ANALYSIS_RATE_MISMATCH', 'DOCUMENT_ANALYSIS_ROUNDING_UNVERIFIED',
  'DOCUMENT_ANALYSIS_DATE_REVIEW', 'DOCUMENT_ANALYSIS_DATE_UNCERTAIN', 'DOCUMENT_ANALYSIS_MISSING_FIELDS',
]);

export function invalidResponseDiagnostic(job: AnalysisJob, outcome: AnalysisOutcome & { decisionReason?: string }) {
  const code = outcome.technicalCode;
  const reason = outcome.decisionReason;
  return {
    event: 'document_ai_invalid_response',
    stage: 'complete',
    jobId: job.id,
    documentId: job.claim_id ?? undefined,
    provider: job.provider === 'openai' || job.provider === 'anthropic' ? job.provider : 'unknown',
    attempt: job.attempts,
    completionAttempt: job.completion_attempts,
    errorCode: 'INVALID_AI_RESPONSE',
    cause: knownCodes.has(code) ? code : 'UNSPECIFIED',
    decisionReason: reason === 'ambiguous' || reason === 'unreadable' ? reason : undefined,
    responseChars: typeof outcome.rawResponse === 'string' ? outcome.rawResponse.length : undefined,
  };
}

function object(value: unknown) {
  try {
    const result = typeof value === 'string' ? JSON.parse(value) : value;
    return result && typeof result === 'object' ? result : {};
  } catch { return {}; }
}

export function receiptRows(value: unknown): Record<string, unknown>[] {
  const rows = object(value).invoices;
  return Array.isArray(rows) ? rows : [];
}

export function reviewOf(job: AnalysisJob) {
  const outcome = object(job.result_json);
  if (job.error_code !== 'INVALID_AI_RESPONSE' || outcome.invoices !== null) return;
  const {cause,decisionReason} = invalidResponseDiagnostic(job,outcome);
  const rows = receiptRows(outcome.rawResponse);
  const row = rows.length === 1 ? rows[0] : undefined;
  const reviewFields = row ? Object.fromEntries(
    ['supplier','invoice_number','date','currency','amount','vat','amount_before_vat'].flatMap<[string,string|number]>(key => {
      const v = row[key];
      return typeof v === 'string' && v.trim() ? [[key,v.slice(0,100)]] :
        typeof v === 'number' && Number.isFinite(v) ? [[key,v]] : [];
    })
  ) : undefined;
  const missing = row ? ['date','amount','currency'].filter(key=>row[key]==null) : [];
  const category = /MISSING_FIELDS|CURRENCY_UNRESOLVED|INCOMPLETE_VAT_SPLIT/.test(cause)
    ? 'partial' : rows.length ? 'contradiction' : 'technical';
  const freshAnalysis = job.state==='BLOCKED' && job.purpose==='DOCUMENT' && !!job.claim_id &&
    job.provider==='openai' && cause!=='UNSPECIFIED' && cause!=='PROVIDER_REFUSAL' &&
    !object(job.context_json).freshAnalysis;
  return {analysisReason:decisionReason ?? cause,category,reviewFields,missing,freshAnalysis};
}
