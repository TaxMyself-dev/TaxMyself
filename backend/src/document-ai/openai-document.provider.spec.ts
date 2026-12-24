import { Logger } from '@nestjs/common';
import { documentAiFailure } from './document-ai.failure';
import { OpenAiDocumentProvider } from './openai-document.provider';
import { loadAgentBundle } from '../agent-harness/agent-bundle-loader';
jest.mock('../agent-harness/agent-bundle-loader', () => ({
  loadAgentBundle: jest.fn(),
}));
const input = {
  bytes: Buffer.from('fixture'),
  mimeType: 'image/png',
  catalog: [],
  gmailPolicy: false,
  images: 1,
  estimatedInput: 100,
  maxOutputTokens: 100,
  quotaGroup: 'test-pool',
};
describe('OpenAI document provider', () => {
  const original = { ...process.env },
    analyzeDocument = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.OPENAI_API_KEY = 'offline';
    process.env.AGENT_MODEL = 'different-chat-model';
    process.env.OPENAI_QUOTA_PROFILES = JSON.stringify([
      {
        group: 'test-pool',
        models: ['frozen-ocr-model', 'new-ocr-model'],
        rpm: 60,
        tpm: 60000,
        ipm: 100,
        headroomPercent: 0,
        tokenRule: 'max_input_output',
      },
    ]);
    (loadAgentBundle as jest.Mock).mockResolvedValue({
      analyzeDocument,
      documentAnalysisProtocolVersion: 2,
    });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => {
    process.env = original;
  });
  it('logs the loader code and source location without private error data', async () => {
    const logger = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    process.env.AGENT_BUNDLE_PATH = '/private/override.mjs';
    const failure = Object.assign(new Error('private file and token'), {
      code: 'ERR_MODULE_NOT_FOUND',
      stack:
        'Error: private file and token\n    at probe (/private/worker.mjs:10:20)',
    });
    (loadAgentBundle as jest.Mock).mockRejectedValueOnce(failure);
    await expect(
      new OpenAiDocumentProvider().analyze(input, 'frozen-ocr-model'),
    ).rejects.toMatchObject({ code: 'OPENAI_DOCUMENT_UNAVAILABLE' });
    expect(logger).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'document.ai.bundle_load_failed',
        stage: 'import',
        bundleSource: 'override',
        failure: [expect.objectContaining({ code: 'ERR_MODULE_NOT_FOUND' })],
        frames: ['worker.mjs:10:20'],
      }),
    );
    expect(JSON.stringify(logger.mock.calls)).not.toMatch(
      /private|token|override\.mjs/,
    );
    expect(analyzeDocument).not.toHaveBeenCalled();
  });
  it.each([
    [{}, 'missing_export', 'OPENAI_DOCUMENT_UNAVAILABLE'],
    [
      { documentAnalysisProtocolVersion: 1, analyzeDocument },
      'protocol_mismatch',
      'OPENAI_DOCUMENT_PROTOCOL_MISMATCH',
    ],
  ])(
    'logs a bundle contract failure at stage %j',
    async (bundle, stage, code) => {
      const logger = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      delete process.env.AGENT_BUNDLE_PATH;
      (loadAgentBundle as jest.Mock).mockResolvedValueOnce(bundle);
      await expect(
        new OpenAiDocumentProvider().analyze(input, 'frozen-ocr-model'),
      ).rejects.toMatchObject({ code });
      expect(logger).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'document.ai.bundle_load_failed',
          bundleSource: 'default',
          stage,
        }),
      );
      expect(analyzeDocument).not.toHaveBeenCalled();
    },
  );
  it('rejects an unmapped model before loading or paying', async () => {
    await expect(
      new OpenAiDocumentProvider().analyze(input, 'wrong'),
    ).rejects.toMatchObject({ code: 'AI_CONFIG_QUOTA_MODEL_UNMAPPED: wrong' });
    expect(loadAgentBundle).not.toHaveBeenCalled();
  });
  it('rejects a different quota pool for a frozen job', async () => {
    await expect(
      new OpenAiDocumentProvider().analyze(
        { ...input, quotaGroup: 'old-pool' },
        'frozen-ocr-model',
      ),
    ).rejects.toMatchObject({ code: 'AI_CONFIG_FROZEN_QUOTA_GROUP_MISMATCH' });
  });
  it('passes the frozen OCR model independently of AGENT_MODEL', async () => {
    analyzeDocument.mockResolvedValue({ invoices: [], rawResponse: '{}' });
    await new OpenAiDocumentProvider().analyze(input, 'frozen-ocr-model');
    expect(analyzeDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'frozen-ocr-model',
        maxOutputTokens: 100,
        images: 1,
      }),
    );
  });
  it('rechecks blocked senders before invoking the bundle', async () => {
    await expect(
      new OpenAiDocumentProvider().analyze(
        {
          ...input,
          beforeAnalyze: async () => {
            throw new Error('EMAIL_SENDER_BLOCKED');
          },
        },
        'frozen-ocr-model',
      ),
    ).rejects.toMatchObject({ code: 'EMAIL_SENDER_BLOCKED' });
    expect(analyzeDocument).not.toHaveBeenCalled();
  });
  it.each([500, undefined])(
    'retains ambiguous paid outcome %s without replay',
    async (statusCode) => {
      analyzeDocument.mockRejectedValueOnce({ statusCode });
      await expect(
        new OpenAiDocumentProvider().analyze(input, 'frozen-ocr-model'),
      ).rejects.toThrow('AI_UNKNOWN_OUTCOME');
      expect(analyzeDocument).toHaveBeenCalledTimes(1);
    },
  );
  it('preserves sanitized timeout diagnostics and request identity without replay', async () => {
    const cause = Object.assign(new Error('private document and token'), {
      name: 'TimeoutError',
      code: 'ETIMEDOUT',
      statusCode: 504,
      responseHeaders: { 'x-request-id': 'req_test-123' },
    });
    analyzeDocument.mockRejectedValueOnce(cause);
    let failure: any;
    try {
      await new OpenAiDocumentProvider().analyze(input, 'frozen-ocr-model');
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({
      message: 'AI_UNKNOWN_OUTCOME',
      requestId: 'req_test-123',
      cause,
    });
    const diagnostic = documentAiFailure(failure);
    expect(diagnostic).toMatchObject([
      { requestId: 'req_test-123' },
      { type: 'TimeoutError', code: 'ETIMEDOUT', httpStatus: 504 },
    ]);
    expect(JSON.stringify(diagnostic)).not.toMatch(
      /private|document and token/,
    );
    expect(analyzeDocument).toHaveBeenCalledTimes(1);
  });
  it('honors Retry-After for confirmed 429', async () => {
    analyzeDocument.mockRejectedValueOnce({
      statusCode: 429,
      responseHeaders: { 'retry-after': '12' },
    });
    await expect(
      new OpenAiDocumentProvider().analyze(input, 'frozen-ocr-model'),
    ).rejects.toMatchObject({ code: 'RATE_LIMIT', retryAfterSeconds: 12 });
  });
  it('does not mark a confirmed unpaid admission failure UNKNOWN', async () => {
    analyzeDocument.mockRejectedValueOnce({
      cause: { unpaid: true, retryable: true, code: 'AI_QUOTA_DB_UNAVAILABLE' },
    });
    await expect(
      new OpenAiDocumentProvider().analyze(input, 'frozen-ocr-model'),
    ).rejects.toMatchObject({ code: 'RATE_LIMIT' });
  });
  it('retains invalid financial evidence for email review', async () => {
    const outcome = {
      invoices: null,
      intakeDecision: 'uncertain',
      rawResponse: '{}',
      technicalCode: 'DOCUMENT_ANALYSIS_VAT_MISMATCH',
    };
    analyzeDocument.mockResolvedValueOnce(outcome);
    await expect(
      new OpenAiDocumentProvider().analyze(
        { ...input, gmailPolicy: true },
        'frozen-ocr-model',
      ),
    ).resolves.toEqual(outcome);
  });
  it('uses existing Gmail six-type parser', async () => {
    analyzeDocument.mockResolvedValueOnce({
      invoices: [],
      rawResponse:
        '{"decision":"accounting","invoices":[{"document_type":"contract"}]}',
    });
    await expect(
      new OpenAiDocumentProvider().analyze(
        { ...input, gmailPolicy: true },
        'frozen-ocr-model',
      ),
    ).resolves.toMatchObject({ invoices: null, intakeDecision: 'uncertain' });
  });
});

it('refuses an old bundle contract before any paid extraction', async () => {
  const old = { ...process.env };
  try {
    process.env.OPENAI_API_KEY = 'offline';
    process.env.OPENAI_QUOTA_PROFILES = JSON.stringify([
      {
        group: 'test-pool',
        models: ['model'],
        rpm: 60,
        tpm: 60000,
        ipm: 100,
        headroomPercent: 0,
        tokenRule: 'max_input_output',
      },
    ]);
    const analyzeDocument = jest.fn();
    (loadAgentBundle as jest.Mock).mockResolvedValue({ analyzeDocument });
    await expect(
      new OpenAiDocumentProvider().analyze(input, 'model'),
    ).rejects.toMatchObject({ code: 'OPENAI_DOCUMENT_PROTOCOL_MISMATCH' });
    expect(analyzeDocument).not.toHaveBeenCalled();
  } finally {
    process.env = old;
  }
});
