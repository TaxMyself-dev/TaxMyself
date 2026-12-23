import { Logger } from '@nestjs/common';
import { EmailProviderError } from '../providers/email-provider.error';
import { EmailWorkAuditFile } from '../../email-intake/email-work-audit';
import { emailAccessScope, traceEmailStage } from './email-access-audit';

describe('mail pipeline diagnostic stages', () => {
  afterEach(() => jest.restoreAllMocks());

  it('correlates per-item start and failure, preserves the error and excludes raw provider data', async () => {
    const logger = { debug: jest.fn(), warn: jest.fn() } as unknown as Logger;
    const disk = jest.spyOn(EmailWorkAuditFile.prototype, 'write').mockResolvedValue(undefined);
    const error = Object.assign(new EmailProviderError('CONFIG', {
      httpStatus: 401, providerCode: 'invalid_api_key',
    }), { cause: new Error('private token and document body') });

    await expect(emailAccessScope.run({ runId: 'run-1', itemId: 'item-2' }, () =>
      traceEmailStage(logger, 'email.scan.item', 'read_message', async () => { throw error; }),
    )).rejects.toBe(error);

    const started = JSON.parse((logger.debug as jest.Mock).mock.calls[0][0]);
    const failed = JSON.parse((logger.warn as jest.Mock).mock.calls[0][0]);
    expect(started).toMatchObject({ runId: 'run-1', itemId: 'item-2', stage: 'read_message', outcome: 'started' });
    expect(failed).toMatchObject({
      workerInstance: started.workerInstance, revision: started.revision, runId: 'run-1', itemId: 'item-2',
      outcome: 'failed', category: 'CONFIG', httpStatus: 401, providerCode: 'invalid_api_key',
    });
    expect(JSON.stringify(failed)).not.toContain('private token and document body');
    expect(disk).toHaveBeenCalledTimes(2);
  });

  it('records the missing model variable on a correlated processing failure', async () => {
    const logger = { debug: jest.fn(), warn: jest.fn() } as unknown as Logger;
    jest.spyOn(EmailWorkAuditFile.prototype, 'write').mockResolvedValue(undefined);
    await expect(emailAccessScope.run({ runId: 'run-1', importId: 5 }, () =>
      traceEmailStage(logger, 'email.work.stage', 'queue_analysis', async () => {
        throw new Error('AI_CONFIG_REQUIRED: DOCUMENT_AI_OPENAI_MODEL');
      }),
    )).rejects.toThrow('DOCUMENT_AI_OPENAI_MODEL');
    expect(JSON.parse((logger.warn as jest.Mock).mock.calls[0][0])).toMatchObject({
      runId: 'run-1', importId: 5, stage: 'queue_analysis',
      causes: [{ reason: 'AI_CONFIG_REQUIRED: DOCUMENT_AI_OPENAI_MODEL' }],
    });
  });
});
