import { AnalysisJob, analysisContext } from './document-ai.types';
import { reviewOf } from './invalid-response-diagnostic';

// Only definite extraction failures for which reading pixels instead of the
// embedded PDF text can help. Never retry a provider or persistence failure.
export function needsPdfRendering(job: AnalysisJob) {
  if (
    job.provider !== 'openai' ||
    job.purpose !== 'DOCUMENT' ||
    job.mime_type !== 'application/pdf' ||
    job.size > 10 * 1024 * 1024
  )
    return false;
  const pages = analysisContext(job.timings_json).pages;
  if (pages != null && (!Number.isInteger(pages) || pages < 1 || pages > 5))
    return false;
  const review = reviewOf({ ...job, error_code: 'INVALID_AI_RESPONSE' });
  if (!review) return false;
  if (review.analysisReason === 'unreadable')
    return (
      analysisContext(job.result_json).technicalCode ===
      'DOCUMENT_ANALYSIS_UNCERTAIN'
    );
  if (
    [
      'DOCUMENT_ANALYSIS_INVALID_DATE',
      'DOCUMENT_ANALYSIS_DATE_UNCERTAIN',
      'DOCUMENT_ANALYSIS_INVALID_AMOUNT',
      'DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED',
    ].includes(review.analysisReason)
  )
    return true;
  return (
    review.analysisReason === 'DOCUMENT_ANALYSIS_MISSING_FIELDS' &&
    review.missing.length > 0
  );
}

export function canRecoverPdf(job: AnalysisJob) {
  if (
    job.state !== 'COMPLETING' ||
    !job.claim_id ||
    !job.attempt_id ||
    !job.lease_token ||
    !job.content_hash ||
    !job.drive_file_id ||
    job.completion_json
  )
    return false;
  const context = analysisContext(job.context_json);
  return (
    !context.automaticPdfRetry &&
    !context.freshAnalysis &&
    !context.renderPdf &&
    !analysisContext(job.timings_json).reused &&
    needsPdfRendering(job)
  );
}
