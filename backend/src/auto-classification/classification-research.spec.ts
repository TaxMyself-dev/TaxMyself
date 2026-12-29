import { appendFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AutoClassificationModel } from './auto-classification.model';
import { recordClassificationWrite } from './classification-feedback';
import { classificationDiagnostic, ClassificationTelemetry, flushClassificationLogs, withDiagnosticRun } from './classification-telemetry';
import { appendClassificationAudit } from './classification-audit';

const request = jest.fn();
jest.mock('../ai-quota/openai-fetch', () => ({ createQuotaFetch: () => (...args: any[]) => request(...args) }));
jest.mock('../agent-harness/agent-model.config', () => ({ getAgentModelId: () => 'gpt-test' }));
describe('private classification research', () => {
  const owner = 'synthetic-owner', business = 'synthetic-business', externalId = 'synthetic-tx';
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'research-'));
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'development', K_SERVICE: '',
      DB_DATABASE: 'keepintax-dev', LOCALAPPDATA: root, OPENAI_API_KEY: 'fake-secret' });
    jest.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(async () => {
    await flushClassificationLogs();
    jest.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });
  const read = async () => {
    await flushClassificationLogs();
    const dir = join(root, 'Keepintax', 'logs', 'classification-private-dev');
    const files = (await readdir(dir)).filter(name => name.endsWith('.jsonl')).sort();
    const content = (await Promise.all(files.map(name => readFile(join(dir, name), 'utf8')))).join('');
    expect(content).not.toMatch(/synthetic-|fake-secret|private-note|1234567890123456|לעסק בלבד|secret answer|hidden thoughts/);
    return content.trim().split('\n').map(line => JSON.parse(line));
  };
  it('links a mocked retry, validated choice, committed outcome and later change without implying approval', async () => {
    const trace = new ClassificationTelemetry('background');
    const manager: any = { query: jest.fn(), queryRunner: { isTransactionActive: true, transactionDepth: 1 },
      connection: { subscribers: [] } };
    const proposed = { kind: 'rule', subCategoryId: 1, reason: 'secret answer', question: null,
      assessment: { purchaseKnown: true, purpose: 'business', purposeEvidence: 'לעסק בלבד',
        permanentRuleSupported: true, uncertainties: [] } };
    request.mockResolvedValueOnce({ ok: false, status: 503 }).mockResolvedValueOnce({
      ok: true, status: 200, json: async () => ({ status: 'completed', usage: { input_tokens: 35, output_tokens: 9 },
        output: [{ type: 'reasoning', text: 'hidden thoughts' }, { type: 'message', status: 'completed',
          content: [{ type: 'output_text', text: JSON.stringify(proposed) }] }] }),
    });
    await trace.run(async () => trace.group(1, trace.clock(), async () => {
      classificationDiagnostic(owner, business)!('worker.item', () => ({
        externalId, transactionId: 7, parentId: 'synthetic-item', authorization: 'fake-secret',
      }));
      const invoke = () => new AutoClassificationModel().decide({
        profile: { business: 'לעסק בלבד' }, categories: [{ id: 1, private: false }],
        transaction: { note: 'private-note 1234567890123456', accountNumber: '1234567890123456' },
      }, [1], { owner, business, actor: owner }, 'synthetic-item');
      await expect(invoke()).rejects.toThrow('MODEL_UNAVAILABLE');
      const choice = await withDiagnosticRun(invoke, [7]);
      expect(choice.kind).toBe('rule');
      await appendClassificationAudit(manager, { owner, business, runId: trace.runId, event: 'outcome',
        transactionId: 7, outcome: 'classified', subCategoryId: choice.subCategoryId });
      const listener = manager.connection.subscribers[0];
      manager.queryRunner.transactionDepth = 2;
      recordClassificationWrite(manager, owner, business, 'feedback.rolled_back', externalId, () => ({}));
      manager.queryRunner.transactionDepth = 1;
      listener.afterTransactionRollback(manager);
      expect((await read()).some(e => e.phase === 'audit.outcome')).toBe(false);
      manager.queryRunner.isTransactionActive = false;
      listener.afterTransactionCommit(manager);
    }));
    recordClassificationWrite(undefined, owner, business, 'feedback.manual', externalId,
      () => ({ previous: { subCategoryId: 1 }, final: { subCategoryId: 2 } }));
    const rows = await read();
    expect(rows.map(r => r.phase)).toEqual(['worker.item','model.input','provider.http','model.failed',
      'model.input','provider.http','provider.response','model.output','model.raw','model.validated','audit.outcome','feedback.manual']);
    expect(new Set(rows.map(r => r.eventId)).size).toBe(rows.length);
    expect(rows.slice(0, -1).every(r => r.runId === trace.runId && r.group === 1)).toBe(true);
    expect(rows[1].data.attemptId).not.toBe(rows[4].data.attemptId);
    expect(rows[4].data.parentId).toEqual(rows[0].data.parentId);
    expect(rows[4].data.promptVersion).toHaveLength(64);
    expect(rows[6].data.usage.input_tokens).toBe(35);
    expect(rows[8].data.raw.subCategoryId).toBe(1);
    expect(rows[9].data.validated.subCategoryId).toBe(1);
    expect(rows[10].data).toMatchObject({ transactionId: 7, outcome: 'classified', subCategoryId: 1 });
    expect(rows[11].data.externalId).toBe(rows[0].data.externalId);
    expect(rows[11].data.final.subCategoryId).toBe(2);
    expect(rows[11].runId).not.toBe(trace.runId);
    expect(rows[4].rowIds).toEqual([7]);
    recordClassificationWrite(undefined, owner, 'synthetic-other-business', 'feedback.expense_confirmed',
      externalId, () => ({ subCategoryId: 9 }));
    await flushClassificationLogs();
    const dir = join(root, 'Keepintax', 'logs', 'classification-private-dev');
    const file = join(dir, rows[0].at.slice(0, 10) + '.jsonl');
    await appendFile(file, JSON.stringify(rows[0]) + '\n{broken\n');
    const { summarize } = require('../../scripts/read-classification-run.cjs');
    const report = await summarize(dir, trace.runId);
    expect(report.matched).toBe(11);
    expect(report.fileHealth).toMatchObject({ duplicates: 1, invalid: 1 });
    expect(report.attempts).toHaveLength(2);
    expect(report.rows).toMatchObject([{ transactionId: 7, saved: 1, evidence: 'unknown',
      feedback: [{ action: 'feedback.manual', subCategoryId: 2 }], missingOutcome: false }]);
  });
  it('keeps classification independent of broken storage and emits a safe warning', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await writeFile(join(root, 'Keepintax'), 'blocked');
    expect(() => classificationDiagnostic(owner, business)!('worker.item', () => ({ externalId }))).not.toThrow();
    await flushClassificationLogs();
    expect(warn).toHaveBeenCalledWith('ONBOARDING_CLASSIFICATION_LOCAL_LOG_UNAVAILABLE');
  });
});
