/** Never log raw provider bodies, document text, SQL, credentials or messages. */
export function documentAiFailure(error: any) {
  const causes: Record<string, unknown>[] = [];
  const seen = new Set<unknown>();
  for (
    let current = error;
    current && !seen.has(current) && causes.length < 4;
    current = current.cause || current.driverError || current.originalError
  ) {
    seen.add(current);
    const safe = (value: unknown) =>
      typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(value)
        ? value
        : undefined;
    const status = Number(
      current.statusCode ?? current.status ?? current.response?.status,
    );
    causes.push({
      type: safe(current.name) || 'Error',
      code: safe(current.code),
      errno: Number.isInteger(current.errno) ? current.errno : undefined,
      sqlState:
        typeof current.sqlState === 'string' &&
        /^[A-Z0-9]{5}$/.test(current.sqlState)
          ? current.sqlState
          : undefined,
      httpStatus: status >= 100 && status <= 599 ? status : undefined,
      requestId:
        typeof current.requestId === 'string' &&
        /^[A-Za-z0-9_-]{1,160}$/.test(current.requestId)
          ? current.requestId
          : undefined,
    });
  }
  return causes;
}
