export interface UnpaidAdmission {
  unpaid: true;
  code: string;
  retryable: boolean;
}
export function unpaidAdmission(error: unknown): UnpaidAdmission | undefined {
  let current: any = error;
  for (let depth = 0; current && depth < 8; depth++) {
    if (
      current.unpaid === true &&
      typeof current.code === 'string' &&
      typeof current.retryable === 'boolean'
    )
      return current;
    current = current.cause;
  }
  return undefined;
}
