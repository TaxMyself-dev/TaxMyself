import { BadRequestException } from '@nestjs/common';

export const EMAIL_STAGES = ['LIST', 'READ', 'FILTER', 'ATTACHMENTS', 'LINKS', 'INSPECT', 'STORE', 'QUEUE', 'ANALYZE', 'COMPLETE'] as const;
export type EmailStage = typeof EMAIL_STAGES[number];
export interface EmailPipelineOptions {
  stopAfter: EmailStage;
  sources: 'attachments' | 'links' | 'both';
  concurrency: number;
  progressive?: true;
  stageSlots?: Partial<Record<EmailStage, number>>;
}
export function progressiveStageSlots(): NonNullable<EmailPipelineOptions['stageSlots']> {
  const slots: Partial<Record<EmailStage, number>> = {};
  for (const stage of ['FILTER', 'ATTACHMENTS', 'LINKS', 'INSPECT', 'STORE', 'QUEUE', 'COMPLETE'] as const) {
    const name = 'EMAIL_PIPELINE_' + stage + '_SLOTS';
    const raw = process.env[name];
    if (!raw) continue;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 12) throw new Error('INVALID_' + name);
    slots[stage] = value;
  }
  return slots;
}

export function pipelineOptions(value: unknown): EmailPipelineOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('Invalid pipeline settings');
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => !['stopAfter', 'sources', 'concurrency'].includes(k)) ||
      !EMAIL_STAGES.includes(v.stopAfter as EmailStage) || !['attachments', 'links', 'both'].includes(String(v.sources)) ||
      !Number.isInteger(v.concurrency) || Number(v.concurrency) < 1 || Number(v.concurrency) > 4)
    throw new BadRequestException('Invalid pipeline settings');
  return { stopAfter: v.stopAfter as EmailStage, sources: v.sources as EmailPipelineOptions['sources'], concurrency: Number(v.concurrency) };
}
export function selectedSource(options: EmailPipelineOptions, path: string): boolean {
  return options.sources === 'both' || (path.startsWith('link:') ? options.sources === 'links' : options.sources === 'attachments');
}
export function savedEmailPipelineState(context: Record<string, any>, importRunId: string, existing: boolean): string {
  if (context.pipelineRunId && context.pipelineRunId !== importRunId) throw new Error('PIPELINE_ORIGIN_CHANGED');
  if (context.pipelineRunId) return existing ? 'PIPELINE_MOVE_HELD' : 'PIPELINE_RESULT_HELD';
  return existing ? 'MOVE_PROCESSED' : 'RESULT_SAVED';
}
export function safePipelineError(error: any): { code: string; causeCode?: string; httpStatus?: number } {
  const cause = error?.cause?.driverError || error?.cause || error?.driverError || error;
  const codedMessage = typeof error?.message === 'string' ? error.message.split(':')[0] : undefined;
  const safe = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(v) ? v : undefined;
  const providerError = error?.response?.data?.error ?? cause?.response?.data?.error;
  const status = [error?.response?.status, error?.statusCode, error?.status, cause?.status, providerError?.code, error?.code]
    .map(value => typeof value === 'string' && /^\d{3}$/.test(value) ? Number(value) : value)
    .find(value => Number.isInteger(value) && value >= 400 && value <= 599);
  const httpStatus = typeof status === 'number' ? status : undefined;
  const code = [providerError?.errors?.[0]?.reason, providerError?.status, error?.code, error?.category, cause?.code, codedMessage]
    .map(safe).find(value => value && !/^\d{3}$/.test(value));
  return { code: code || (httpStatus ? 'HTTP_' + httpStatus : 'OPERATION_FAILED'),
    ...(safe(cause?.code) ? { causeCode: safe(cause.code) } : {}), ...(httpStatus ? { httpStatus } : {}) };
}
export function validatePipelineDates(from: string, to: string, today: string) {
  const valid = (s: string) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
  if (!valid(from) || !valid(to) || from > to || to > today || from < today.slice(0, 4) + '-01-01')
    throw new BadRequestException('Invalid date range');
}

/** Bounded pool; settles every admitted operation before the stage can finish. */
export async function pipelinePool<T>(values: T[], cap: number, operation: (item: T) => Promise<void>) {
  let next = 0;
  const results = await Promise.allSettled(Array.from({ length: Math.min(cap, values.length) }, async () => {
    while (next < values.length) { const value = values[next++]; await operation(value); }
  }));
  const failed = results.find(r => r.status === 'rejected') as PromiseRejectedResult | undefined;
  if (failed) throw failed.reason;
}
