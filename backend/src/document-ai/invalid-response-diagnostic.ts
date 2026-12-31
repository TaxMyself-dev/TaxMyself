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
