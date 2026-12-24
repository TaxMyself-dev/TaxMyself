import { HttpException, Logger } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { emailWorkerScope } from '../../email-intake/email-worker-scope';
import { emailWorkFailure } from '../../email-intake/email-work-failure';
import { EmailWorkAuditFile } from '../../email-intake/email-work-audit';
import { EmailProviderError } from '../providers/email-provider.error';

interface EmailAccessScope {
  traceId?: string;
  connectionTraceId?: string;
  runId?: string;
  integrationId?: number;
  tool?: string;
  page?: 'first' | 'next';
  itemId?: string;
  importId?: number;
  jobId?: string;
}

export const emailAccessScope = new AsyncLocalStorage<EmailAccessScope>();
const audit = new EmailWorkAuditFile(undefined, undefined, 'email-access');
const workerInstance = randomUUID();
const safeRevision = (value?: string) => value && /^[A-Za-z0-9._-]{1,120}$/.test(value) ? value : undefined;

export function emailDiagnosticRuntime() {
  const provider = process.env.DOCUMENT_AI_PROVIDER;
  const model = provider === 'openai' ? process.env.DOCUMENT_AI_OPENAI_MODEL
    : provider === 'anthropic' ? process.env.DOCUMENT_AI_ANTHROPIC_MODEL : undefined;
  let scope = 'invalid';
  try { scope = emailWorkerScope() ?? 'unscoped'; } catch { /* Preserve the original processing error. */ }
  return {
    workerInstance, pid: process.pid,
    revision: safeRevision(process.env.K_REVISION) ?? safeRevision(process.env.BUILD_REVISION) ?? 'local',
    workerScope: scope,
    documentAiProvider: provider === 'openai' || provider === 'anthropic' ? provider : 'unset_or_invalid',
    documentAiModelConfigured: !!model && model.trim() === model,
  };
}

export function correlateEmailConnection(state: string): void {
  const scope = emailAccessScope.getStore();
  if (scope && state && state.length <= 512)
    scope.connectionTraceId = createHash('sha256').update(state).digest('hex').slice(0, 24);
}

export function emailAccessErrorFields(error: unknown) {
  const value = error as { status?: unknown; message?: unknown } | undefined;
  const config = typeof value?.message === 'string'
    ? /^(AI_CONFIG_[A-Z_]+): (DOCUMENT_AI_[A-Z_0-9]+|OPENAI_QUOTA_PROFILES)$/.exec(value.message) : null;
  const status = Number(error instanceof EmailProviderError ? error.details.httpStatus : error instanceof HttpException ? error.getStatus() : value?.status);
  return {
    category: error instanceof EmailProviderError ? error.category : undefined,
    httpStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined,
    providerCode: error instanceof EmailProviderError ? error.details.providerCode : undefined,
    configurationCode: config?.[1],
    configurationVariable: config?.[2],
  };
}

// Callers supply only internal stage names and sanitized fields, never provider payloads.
export function recordEmailAccess(logger: Logger, fields: Record<string, unknown>, failed = false) {
  const event = { at: new Date().toISOString(), ...emailDiagnosticRuntime(), ...emailAccessScope.getStore(), ...fields };
  if (failed) logger.warn(JSON.stringify(event));
  else logger.debug(JSON.stringify(event));
  void audit.write(event).catch(() => logger.warn('Email access audit unavailable'));
}

/** Record each business stage without retaining its arguments or output. */
export async function traceEmailStage<T>(logger: Logger, event: string, stage: string, action: () => Promise<T>): Promise<T> {
  const started = performance.now();
  recordEmailAccess(logger, { event, stage, outcome: 'started' });
  try {
    const result = await action();
    recordEmailAccess(logger, { event, stage, outcome: 'completed', ms: Math.round(performance.now() - started) });
    return result;
  } catch (error) {
    const { causes } = emailWorkFailure({}, stage, error);
    recordEmailAccess(logger, { event, stage, outcome: 'failed', ms: Math.round(performance.now() - started),
      ...emailAccessErrorFields(error), causes }, true);
    throw error;
  }
}
