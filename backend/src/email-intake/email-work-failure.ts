/** Bounded diagnostics: never persist raw messages, SQL, URLs, headers or provider bodies. */
export class EmailWorkStageError extends Error {
  constructor(readonly stage: string, readonly cause: unknown) {
    super('Email processing stage failed');
    this.name = 'EmailWorkStageError';
  }
}
const reasons = new Set([
  'Business scope mismatch',
  'File outside intake destination',
  'AI file outside business inbox',
  'File outside processing destination',
  'Email lease changed',
  'Gmail work lease changed',
  'Email handoff lease changed',
  'Analysis identity reservation failed',
  'Email claim missing',
  'Invalid saved decision',
  'Routing duplicate is not safely completed',
  'Routing duplicate file is unavailable or changed',
  'Routing duplicate changed during verification',
  'No deletion authorization',
  'Deletion ownership mismatch',
  'Lease changed',
  'Invalid analysis identity',
  'Invalid work field',
  'Diagnostic source or lease missing',
  'Durable Gmail storage unavailable',
  'Document analysis storage unavailable; reviewed schema is required',
  'DOCUMENT_ROUND_CANCELLED',
]);
const safeCode = (v: unknown) =>
  typeof v === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/.test(v)
    ? v
    : undefined;
export function emailWorkFailure(work: any, stage: string, error: unknown) {
  const causes: any[] = [];
  const seen = new Set<any>();
  const pending: any[] = [error];
  if (error instanceof EmailWorkStageError) stage = error.stage;
  while (pending.length && seen.size < 5) {
    const current = pending.shift();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    if (!(current instanceof EmailWorkStageError)) {
      const status = Number(
        current.response?.status ??
          current.status ??
          (typeof current.code === 'number' ? current.code : NaN),
      );
      const reason = current.response?.data?.error?.errors?.[0]?.reason;
      const message =
        typeof current.message === 'string' ? current.message : '';
      const capacity =
        /^Document AI capacity requires (DOCUMENT_AI_[A-Z_]+)$/.exec(message);
      const runtimeConfig = /^AI_CONFIG_(?:REQUIRED|POSITIVE_INTEGER|MODEL): (DOCUMENT_AI_[A-Z_]+)$/.test(message);
      const typeError =
        /^Cannot read properties of (undefined|null) \(reading '([a-zA-Z_$][a-zA-Z0-9_$]*)'\)$/.test(
          message,
        );
      const frames = (
        typeof current.stack === 'string' ? current.stack.split('\n') : []
      )
        .filter(
          (line) =>
            /^\s*at /.test(line) &&
            /[\\/]backend[\\/](src|dist)[\\/]/.test(line),
        )
        .slice(0, 3)
        .map((line) =>
          line
            .replace(/^.*?[\\/]backend[\\/]/, 'backend/')
            .replace(/\\/g, '/')
            .slice(0, 220),
        );
      causes.push({
        type: safeCode(current.name) || 'Error',
        code: safeCode(current.code),
        sqlState:
          typeof current.sqlState === 'string' &&
          /^[A-Z0-9]{5}$/.test(current.sqlState)
            ? current.sqlState
            : undefined,
        errno: Number.isInteger(current.errno) ? current.errno : undefined,
        httpStatus: status >= 100 && status <= 599 ? status : undefined,
        providerReason: safeCode(reason),
        reason:
          reasons.has(message) || capacity || runtimeConfig || typeError ? message : undefined,
        frames,
      });
    }
    pending.push(
      current.cause,
      current.driverError,
      current.originalError,
      ...(Array.isArray(current.errors) ? current.errors.slice(0, 2) : []),
    );
  }
  return {
    at: new Date().toISOString(),
    importId: work.id,
    runId: work.email_run_id || null,
    stage,
    state: work.email_work_state,
    attempt: (work.email_attempts || 0) + 1,
    causes,
  };
}
export type EmailWorkFailure = ReturnType<typeof emailWorkFailure>;
