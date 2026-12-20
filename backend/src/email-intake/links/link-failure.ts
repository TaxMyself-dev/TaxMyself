const stages = new Set([
  'direct_fetch',
  'static_selection',
  'browser_wait',
  'browser_start',
  'browser_navigation',
  'browser_selection',
  'browser_download',
  'cleanup',
  'unknown',
]);
const reasons = new Set([
  'SANDBOX_UNSUPPORTED', 'EXECUTABLE_MISSING', 'OVERALL_TIMEOUT', 'BROWSER_SLOT_TIMEOUT',
  'MODEL_INPUT_LIMIT', 'MODEL_CALL_LIMIT', 'MODEL_COST_LIMIT', 'MODEL_NOT_CONFIGURED',
  'MODEL_HTTP_ERROR', 'MODEL_RESPONSE_INCOMPLETE', 'MODEL_INVALID_SELECTION', 'MODEL_REQUESTED_MANUAL',
  'NO_SAFE_CANDIDATE', 'NO_FILE_AFTER_SELECTION',
]);
const codes = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EACCES',
  'EPERM',
  'ENOENT',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_CERT_AUTHORITY_INVALID',
  'ABORT_ERR',
]);
const types = new Set([
  'AbortError',
  'TimeoutError',
  'TargetCloseError',
  'ProtocolError',
]);
export function unsupportedBrowserSandbox(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return /No usable sandbox|Failed to move to new namespace|zygote_host_impl_linux[^\n]*Operation not permitted/i.test(
    message,
  );
}
/** Only bounded operational facts; never persist stderr, URLs, page text or tokens. */
export function linkFailure(stage: string, error: any, httpStatus?: number) {
  const prior = error?.diagnostic;
  const status = httpStatus ?? prior?.httpStatus;
  return {
    stage: stages.has(prior?.stage)
      ? prior.stage
      : stages.has(stage)
      ? stage
      : 'unknown',
    reason: reasons.has(prior?.reason) ? prior.reason : undefined,
    systemCode: codes.has(error?.code)
      ? error.code
      : codes.has(prior?.systemCode)
      ? prior.systemCode
      : undefined,
    type: types.has(error?.name)
      ? error.name
      : types.has(prior?.type)
      ? prior.type
      : undefined,
    httpStatus:
      Number.isInteger(status) && status >= 100 && status <= 599
        ? status
        : undefined,
    ...(prior?.cleanupFailed === true ? { cleanupFailed: true } : {}),
  };
}
