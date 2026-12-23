import { HttpException, Logger } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { EmailWorkAuditFile } from '../../email-intake/email-work-audit';
import { EmailProviderError } from '../providers/email-provider.error';

interface EmailAccessScope {
  traceId?: string;
  connectionTraceId?: string;
  runId?: string;
  integrationId?: number;
  tool?: string;
  page?: 'first' | 'next';
}

export const emailAccessScope = new AsyncLocalStorage<EmailAccessScope>();
const audit = new EmailWorkAuditFile(undefined, undefined, 'email-access');

export function correlateEmailConnection(state: string): void {
  const scope = emailAccessScope.getStore();
  if (scope && state && state.length <= 512)
    scope.connectionTraceId = createHash('sha256').update(state).digest('hex').slice(0, 24);
}

export function emailAccessErrorFields(error: unknown) {
  const value = error as { status?: unknown } | undefined;
  const status = Number(error instanceof EmailProviderError ? error.details.httpStatus : error instanceof HttpException ? error.getStatus() : value?.status);
  return {
    category: error instanceof EmailProviderError ? error.category : undefined,
    httpStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined,
    providerCode: error instanceof EmailProviderError ? error.details.providerCode : undefined,
  };
}

// Callers supply only internal stage names and sanitized fields, never provider payloads.
export function recordEmailAccess(logger: Logger, fields: Record<string, string | number | boolean | undefined>, failed = false) {
  const event = { at: new Date().toISOString(), pid: process.pid, ...emailAccessScope.getStore(), ...fields };
  if (failed) logger.warn(JSON.stringify(event));
  else logger.log(JSON.stringify(event));
  void audit.write(event).catch(() => logger.warn('Email access audit unavailable'));
}
