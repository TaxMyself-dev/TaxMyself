/** Explicit user retry: reuse durable results and live work before a new attempt. */
export type RetryPlan =
  | 'READY'
  | 'SAVED_RESULT'
  | 'EXISTING_RESULT'
  | 'ALREADY_ACTIVE'
  | 'UNKNOWN_OUTCOME'
  | 'NOT_RETRYABLE'
  | 'PASSWORD_REQUIRED';
export function savedOutcome(value: any): boolean {
  try {
    const result = typeof value === 'string' ? JSON.parse(value) : value;
    return (
      !!result &&
      (Array.isArray(result.invoices) || result.invoices === null) &&
      result.technicalCode !== 'AI_UNKNOWN_OUTCOME'
    );
  } catch {
    return false;
  }
}
/** MySQL BIGINT boolean expressions arrive as strings with TypeORM's defaults. */
export function isLiveLease(value:unknown):boolean {
  // Unknown non-empty representations remain blocked rather than risking duplicate work.
  return value!==undefined&&value!==null&&value!==false&&value!==0&&value!=='0';
}
export function documentRetryPlan(
  work: any,
  jobs: any[],
  claims: any[],
): RetryPlan {
  // A stopped run must resume its saved stage through the run controls, never generic re-analysis.
  if (/^(WAIT_TIMEOUT|USER_STOPPED):/.test(work?.email_error_code || '')) return 'NOT_RETRYABLE';
  if (
    work &&
    (work.email_decision === 'NOT_ACCOUNTING' ||
      work.email_deleted_at ||
      [
        'DELETED',
        'DELETE_PENDING',
        'DELETE_RETRY',
        'DELETE_UNCONFIRMED',
        'REPLACED',
      ].includes(work.email_work_state))
  )
    return 'NOT_RETRYABLE';
  if (
    work?.email_work_state === 'PASSWORD_REQUIRED' ||
    jobs.some((j) => j.state === 'PASSWORD_REQUIRED')
  )
    return 'PASSWORD_REQUIRED';
  if (
    (work && work.email_work_state !== 'WORK_BLOCKED') ||
    isLiveLease(work?.live_lease) ||
    jobs.some((j) => ['READY', 'UPLOADING'].includes(j.state) || isLiveLease(j.live_lease))
  )
    return 'ALREADY_ACTIVE';
  if (
    claims.some(
      (c) =>
        c.deleted_at || c.confirmed_expense_id || c.matched_transaction_id ||
        [
          'approved',
          'archived',
          'rejected',
          'paired',
          'not_an_expense',
        ].includes(c.status),
    )
  )
    return 'NOT_RETRYABLE';
  if (claims.length && claims.every((c) => c.status === 'pending_review'))
    return 'EXISTING_RESULT';
  // A durable result resumes persistence; it is never sent to the provider again.
  if (
    savedOutcome(work?.email_result_json) ||
    jobs.some((j) => savedOutcome(j.result_json))
  )
    return 'SAVED_RESULT';
  // A generic retry button is not evidence that another paid request is safe.
  // Durable output above can resume; unresolved submissions require investigation.
  if (['UNKNOWN','IN_FLIGHT'].includes(work?.email_ai_state) || jobs.some(j =>
    ['UNKNOWN','IN_FLIGHT','COMPLETING','COMPLETED'].includes(j.state) || !!j.attempt_id))
    return 'UNKNOWN_OUTCOME';
  return work ||
    jobs.some((j) =>
      [
        'BLOCKED',
        'FAILED',
        'UNKNOWN',
        'IN_FLIGHT',
        'PREPARING',
        'COMPLETING',
        'COMPLETED',
      ].includes(j.state),
    )
    ? 'READY'
    : 'NOT_RETRYABLE';
}
