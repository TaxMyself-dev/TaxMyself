import { AnalysisInputError } from "./document-ai.types";
import { DocumentAiWorker } from './document-ai.worker';
import {
  AnalysisJob,
  ProviderRejectedError,
  AnalysisResultFenceError,
} from './document-ai.types';
import { CapacityProfile } from './document-ai.capacity';
const profile: CapacityProfile = {
  provider: 'anthropic',
  model: 'claude-current',
  key: 'test',
  concurrency: 8,
  rpm: 60,
  itpm: 60000,
  otpm: 6000,
  pdfPageTokens: 1000,
  imageTokens: 1000,
  maxOutputTokens: 100,
};
function subject(state = 'PREPARING') {
  const job = {
    id: 'job',
    owner: 'owner',
    business: 'business',
    provider: 'anthropic',
    model: 'claude-frozen',
    capacity_key: 'test',
    state,
    lease_token: 'lease',
    attempts: 1,
    created_at: new Date(),
    result_json: { invoices: [], rawResponse: 'saved' },
  } as any as AnalysisJob;
  const store: any = {
    patch: jest.fn(async (j: any, v: any) => Object.assign(j, v)),
    heartbeat: jest.fn(),
    admit: jest.fn(async (j: any) => {
      j.state = 'IN_FLIGHT';
      return true;
    }),
    saveResult: jest.fn(async (j: any, _p: any, outcome: any) =>
      Object.assign(j, { state: 'RESULT_SAVED', result_json: outcome }),
    ),
    rejectBeforeProcessing: jest.fn(),
    claimCompletion: jest.fn().mockResolvedValue(null),
    claimNext: jest.fn().mockResolvedValue(null),
  };
  const input = {
    bytes: Buffer.from('synthetic'),
    mimeType: 'application/pdf',
    catalog: [],
    gmailPolicy: true,
    estimatedInput: 100,
    maxOutputTokens: 100,
  };
  const executor: any = {
    prepareQueuedAnalysis: jest.fn().mockResolvedValue(input),
    completeQueuedAnalysis: jest.fn().mockResolvedValue({ documentId: 7 }),
    recoverQueuedUploads: jest.fn(),
  };
  const provider: any = {
    id: 'anthropic',
    analyze: jest
      .fn()
      .mockResolvedValue({ invoices: [], rawResponse: 'result' }),
  };
  const worker = new DocumentAiWorker(store, executor, [provider]);
  return { job, store, input, executor, provider, worker };
}
describe('shared document worker (no real provider)', () => {
  it('eventually drains 300 synthetic jobs without exceeding configured concurrency', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      DOCUMENT_AI_PROVIDER: 'anthropic',
      DOCUMENT_AI_ANTHROPIC_MODEL: 'claude-test',
      DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT: '0',
      DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP: 'test',
      DOCUMENT_AI_MAX_CONCURRENCY: '2',
      DOCUMENT_AI_ANTHROPIC_RPM: '60',
      DOCUMENT_AI_ANTHROPIC_ITPM: '60000',
      DOCUMENT_AI_ANTHROPIC_OTPM: '6000',
      DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS: '1000',
      DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS: '1000',
      DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS: '100',
    });
    const t = subject(),
      jobs = Array.from({ length: 300 }, (_, i) => ({
        ...t.job,
        id: String(i),
      }));
    let active = 0,
      peak = 0;
    t.store.claimNext.mockImplementation(async () => jobs.shift() || null);
    t.provider.analyze.mockImplementation(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      return { invoices: [], rawResponse: 'synthetic' };
    });
    try {
      for (let i = 0; i < 160 && jobs.length; i++) {
        await t.worker.tick();
        await t.worker.drain();
      }
      expect(jobs).toHaveLength(0);
      expect(t.provider.analyze).toHaveBeenCalledTimes(300);
      expect(peak).toBe(2);
    } finally {
      process.env = saved;
    }
  });
  it('uses the frozen job model and saves the result before completing the workflow', async () => {
    const t = subject();
    await t.worker.run(t.job, profile);
    expect(t.provider.analyze).toHaveBeenCalledWith(t.input, 'claude-frozen');
    expect(t.store.saveResult.mock.invocationCallOrder[0]).toBeLessThan(
      t.executor.completeQueuedAnalysis.mock.invocationCallOrder[0],
    );
    expect(t.job.state).toBe('COMPLETED');
  });
  it('retains unknown outcomes and does not replay them', async () => {
    const t = subject();
    t.provider.analyze.mockRejectedValue(new Error('timeout'));
    await t.worker.run(t.job, profile);
    expect(t.job.state).toBe('UNKNOWN');
    expect(JSON.parse(t.job.timings_json)).toMatchObject({
      failureStage: 'provider_call',
      providerOutcomeReceived: false,
      preparationMs: expect.any(Number),
      aiMs: expect.any(Number),
      providerStartedAt: expect.any(String),
    });
    await t.worker.run(t.job, profile);
    expect(t.provider.analyze).toHaveBeenCalledTimes(1);
    expect(t.executor.completeQueuedAnalysis).not.toHaveBeenCalled();
  });
  it('resumes a saved result without another extraction', async () => {
    const t = subject('COMPLETING');
    await t.worker.run(t.job, profile);
    expect(t.provider.analyze).not.toHaveBeenCalled();
    expect(t.executor.prepareQueuedAnalysis).not.toHaveBeenCalled();
    expect(t.job.state).toBe('COMPLETED');
  });
  it('retains saved results after completion failure and reuses them on retry', async () => {
    const t = subject('COMPLETING');
    t.executor.completeQueuedAnalysis.mockRejectedValueOnce(
      new Error('Drive busy'),
    );
    await t.worker.run(t.job, profile);
    expect(t.job.state).toBe('RESULT_SAVED');
    await t.worker.run(t.job, profile);
    expect(t.provider.analyze).not.toHaveBeenCalled();
    expect(t.job.state).toBe('COMPLETED');
  });
  it('does not call the provider before request/token admission', async () => {
    const t = subject();
    t.store.admit.mockResolvedValue(false);
    await t.worker.run(t.job, profile);
    expect(t.provider.analyze).not.toHaveBeenCalled();
  });
  it('releases known rejected requests using Retry-After rather than marking them unknown', async () => {
    const t = subject();
    t.provider.analyze.mockRejectedValue(
      new ProviderRejectedError('RATE_LIMIT', 17),
    );
    await t.worker.run(t.job, profile);
    expect(t.store.rejectBeforeProcessing).toHaveBeenCalledWith(
      t.job,
      profile,
      'RATE_LIMIT',
      17,
    );
    expect(t.store.saveResult).not.toHaveBeenCalled();
  });
  it('can use another registered provider without changing the queue or frozen model', async () => {
    const t = subject();
    t.job.provider = 'openai';
    t.job.model = 'fake-openai-model';
    const provider = {
      id: 'openai',
      analyze: jest
        .fn()
        .mockResolvedValue({ invoices: [], rawResponse: 'canonical' }),
    };
    await new DocumentAiWorker(t.store, t.executor, [provider]).run(t.job, {
      ...profile,
      provider: 'openai',
    });
    expect(provider.analyze).toHaveBeenCalledWith(t.input, 'fake-openai-model');
    expect(t.job.state).toBe('COMPLETED');
  });
  it('fills the entire configured capacity from one business', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      DOCUMENT_AI_PROVIDER: 'anthropic',
      DOCUMENT_AI_ANTHROPIC_MODEL: 'claude-test',
      DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT: '0',
      DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP: 'test',
      DOCUMENT_AI_MAX_CONCURRENCY: '2',
      DOCUMENT_AI_ANTHROPIC_RPM: '60',
      DOCUMENT_AI_ANTHROPIC_ITPM: '60000',
      DOCUMENT_AI_ANTHROPIC_OTPM: '6000',
      DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS: '1000',
      DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS: '1000',
      DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS: '100',
    });
    const t = subject();
    let release: () => void;
    const gate = new Promise<void>((r) => (release = r));
    t.executor.prepareQueuedAnalysis.mockImplementation(async () => {
      await gate;
      return t.input;
    });
    const jobs = Array.from({ length: 2 }, (_, i) => ({
      ...t.job,
      id: String(i),
    }));
    t.store.claimNext.mockImplementation(async () => jobs.shift() || null);
    try {
      await t.worker.tick();
      expect(t.executor.prepareQueuedAnalysis).toHaveBeenCalledTimes(2);
      release();
      await t.worker.drain();
      expect(t.provider.analyze).toHaveBeenCalledTimes(2);
    } finally {
      release?.();
      process.env = saved;
    }
  });
});

describe('paid boundary failure injection (mock provider)', () => {
  it('retries only saving after a returned response, then completes without another paid call', async () => {
    const t = subject();
    t.store.saveResult.mockRejectedValueOnce(
      Error('DB unavailable after response'),
    );
    await t.worker.run(t.job, profile);
    expect(t.job.state).toBe('COMPLETED');
    expect(t.store.saveResult).toHaveBeenCalledTimes(2);
    expect(t.store.saveResult.mock.calls[0][2]).toBe(
      t.store.saveResult.mock.calls[1][2],
    );
    await t.worker.run(t.job, profile);
    expect(t.provider.analyze).toHaveBeenCalledTimes(1);
  });
  it('lease loss during provider execution cannot save or replay the paid result', async () => {
    jest.useFakeTimers();
    const t = subject();
    let release: (value: any) => void;
    t.provider.analyze.mockImplementation(
      () => new Promise((r) => (release = r)),
    );
    t.store.heartbeat.mockRejectedValue(Error('lease fenced'));
    try {
      const pending = t.worker.run(t.job, profile);
      await jest.advanceTimersByTimeAsync(30001);
      release({ invoices: [], rawResponse: 'synthetic' });
      await pending;
      expect(t.store.saveResult).not.toHaveBeenCalled();
      expect(t.job.state).toBe('IN_FLIGHT');
      // Production sweeper quarantines this expired IN_FLIGHT; neither local run nor delivery reclaims it.
      await t.worker.run(t.job, profile);
      expect(t.provider.analyze).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

it('defers before paid admission if preparation consumes the task budget', async () => {
  jest.useFakeTimers();
  const t = subject();
  const {
    documentExecution,
    setDocumentExecutionDeadline,
  } = require('./document-ai.execution');
  const signal = new AbortController().signal;
  setDocumentExecutionDeadline(signal, Date.now() + 54000);
  try {
    await documentExecution.run(signal, () => t.worker.run(t.job, profile));
    expect(t.store.admit).not.toHaveBeenCalled();
    expect(t.provider.analyze).not.toHaveBeenCalled();
    expect(t.job.state).toBe('READY');
  } finally {
    jest.useRealTimers();
  }
});

describe('OpenAI OCR cost integration', () => {
  it('bills OpenAI once with disjoint cached input and the frozen owner scope', async () => {
    const t = subject();
    Object.assign(t.job, {
      provider: 'openai',
      model: 'gpt-6-luna',
      purpose: 'GMAIL',
      attempt_id: 'attempt',
      actor: 'actor',
    });
    t.provider.id = 'openai';
    t.provider.analyze.mockResolvedValue({
      invoices: [],
      rawResponse: '{}',
      usage: { input: 100, output: 10, cacheRead: 80 },
    });
    const costs: any = { record: jest.fn(), settle: jest.fn() };
    await new DocumentAiWorker(t.store, t.executor, [t.provider], costs).run(
      t.job,
      { ...profile, provider: 'openai' },
    );
    expect(costs.record).toHaveBeenCalledWith(
      { owner: 'owner', actor: 'actor', business: 'business' },
      expect.objectContaining({
        id: 'attempt',
        provider: 'openai',
        feature: 'email_intake',
      }),
    );
    expect(costs.settle).toHaveBeenCalledTimes(1);
    expect(costs.settle).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        provider: 'openai',
        status: 'completed',
        units: { input: 20, output: 10, cache_read: 80 },
      }),
    );
    expect(t.provider.analyze).toHaveBeenCalledTimes(1);
    expect(t.job.state).toBe('COMPLETED');
  });
});

describe('bounded result-save retries without provider replay', () => {
  it('tries at most three saves and records a post-response failure when all fail', async () => {
    const t = subject();
    t.provider.analyze.mockResolvedValue({
      invoices: [],
      rawResponse: 'private response',
      providerRequestId: 'req_test',
    });
    t.store.saveResult.mockRejectedValue(
      Object.assign(new Error('secret SQL body'), {
        code: 'ER_LOCK_DEADLOCK',
        sqlState: '40001',
        errno: 1213,
      }),
    );
    await t.worker.run(t.job, profile);
    expect(t.store.saveResult).toHaveBeenCalledTimes(3);
    expect(t.job.state).toBe('UNKNOWN');
    expect(JSON.parse(t.job.timings_json)).toMatchObject({
      failureStage: 'save_result',
      providerOutcomeReceived: true,
      resultSaveAttempts: 3,
      providerRequestId: 'req_test',
      failure: [{ code: 'ER_LOCK_DEADLOCK', sqlState: '40001' }],
    });
    expect(t.job.timings_json).not.toMatch(/private|secret|SQL body/);
    await t.worker.run(t.job, profile);
    expect(t.provider.analyze).toHaveBeenCalledTimes(1);
    expect(t.executor.completeQueuedAnalysis).not.toHaveBeenCalled();
  });
  it('distinguishes an unknown provider call and never retries that call', async () => {
    const t = subject();
    t.provider.analyze.mockRejectedValue(
      Object.assign(new Error('private body'), { code: 'ECONNRESET' }),
    );
    await t.worker.run(t.job, profile);
    expect(JSON.parse(t.job.timings_json)).toMatchObject({
      failureStage: 'provider_call',
      providerOutcomeReceived: false,
      resultSaveAttempts: 0,
      failure: [{ code: 'ECONNRESET' }],
    });
    expect(t.store.saveResult).not.toHaveBeenCalled();
    await t.worker.run(t.job, profile);
    expect(t.provider.analyze).toHaveBeenCalledTimes(1);
  });
  it('succeeds on the third save of the very same result and timings', async () => {
    const t = subject();
    t.store.saveResult
      .mockRejectedValueOnce(Error('temporary'))
      .mockRejectedValueOnce(Error('temporary'));
    await t.worker.run(t.job, profile);
    expect(t.job.state).toBe('COMPLETED');
    expect(t.store.saveResult).toHaveBeenCalledTimes(3);
    const calls = t.store.saveResult.mock.calls;
    expect(
      calls.every((c) => c[2] === calls[0][2] && c[3] === calls[0][3]),
    ).toBe(true);
    expect(t.provider.analyze).toHaveBeenCalledTimes(1);
  });
  it('does not retry a definite result fence mismatch', async () => {
    const t = subject();
    t.store.saveResult.mockRejectedValue(new AnalysisResultFenceError());
    await t.worker.run(t.job, profile);
    expect(t.store.saveResult).toHaveBeenCalledTimes(1);
    expect(t.executor.completeQueuedAnalysis).not.toHaveBeenCalled();
  });
  it('stops retrying saves when the request is cancelled', async () => {
    const t = subject();
    const { documentExecution } = await import('./document-ai.execution');
    const controller = new AbortController();
    t.store.saveResult.mockImplementation(async () => {
      controller.abort();
      throw Error('temporary');
    });
    await documentExecution.run(controller.signal, () =>
      t.worker.run(t.job, profile),
    );
    expect(t.store.saveResult).toHaveBeenCalledTimes(1);
    expect(t.provider.analyze).toHaveBeenCalledTimes(1);
    expect(t.job.state).toBe('UNKNOWN');
    expect(JSON.parse(t.job.timings_json).providerOutcomeReceived).toBe(true);
  });
});

describe('automatic PDF recovery',()=>{
  function failed(code='DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED'){
    const t=subject('RESULT_SAVED');
    Object.assign(t.job,{purpose:'DOCUMENT',mime_type:'application/pdf',size:1024,attempt_id:'first',
      content_hash:'hash',drive_file_id:'file',claim_id:7,provider:'openai',context_json:{},
      result_json:{invoices:null,technicalCode:code,rawResponse:'{"invoices":[{"amount":10}]}'}});
    t.executor.completeQueuedAnalysis.mockRejectedValue(new AnalysisInputError('INVALID_AI_RESPONSE'));
    t.executor.recordQueuedFailure=jest.fn();
    t.store.schedulePdfRecovery=jest.fn().mockResolvedValue(true);
    return t;
  }
  it.each(['DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED','DOCUMENT_ANALYSIS_MISSING_FIELDS',
    'DOCUMENT_ANALYSIS_DATE_UNCERTAIN','DOCUMENT_ANALYSIS_INVALID_DATE','DOCUMENT_ANALYSIS_INVALID_AMOUNT',
    'DOCUMENT_ANALYSIS_UNCERTAIN'])('queues a distinct second attempt after %s', async code=>{
    const t=failed(code);
    if(code==='DOCUMENT_ANALYSIS_UNCERTAIN') t.job.result_json.decisionReason='unreadable';
    await t.worker.run(t.job,profile);
    expect(t.store.schedulePdfRecovery).toHaveBeenCalledTimes(1);
    expect(t.executor.recordQueuedFailure).not.toHaveBeenCalled();
    expect(t.provider.analyze).not.toHaveBeenCalled();
  });
  it.each([{context_json:{automaticPdfRetry:true}},{context_json:{freshAnalysis:true}},
    {attempt_id:null},{timings_json:{pages:6}},{mime_type:'image/jpeg'},{purpose:'FORM_FILL'},
    {purpose:'TRANSACTION_LINK'},{provider:'anthropic'},{timings_json:{reused:1}},
    {result_json:{invoices:null,technicalCode:'DOCUMENT_ANALYSIS_VAT_MISMATCH'}},
    {result_json:{invoices:null,technicalCode:'AI_UNKNOWN_OUTCOME',decisionReason:'unreadable'}},
    {result_json:{invoices:null,technicalCode:'DOCUMENT_ANALYSIS_UNCERTAIN',decisionReason:'ambiguous'}}])
    ('does not loop or rerun unrelated errors %j', async fields=>{
      const t=failed();Object.assign(t.job,fields);
      await t.worker.run(t.job,profile);
      expect(t.store.schedulePdfRecovery).not.toHaveBeenCalled();
      expect(t.job.state).toBe('BLOCKED');
    });
});
