import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BusinessUnderstandingModel,
  UnderstandingInput,
  validateUnderstandingInput,
  validateUnderstandingOutput,
  understandingTransportSchema,
} from './business-understanding';
const Ajv = require('ajv');
const folder = resolve(
  __dirname,
  '../../../docs/features/business-understanding',
);
const schema = JSON.parse(
  readFileSync(resolve(folder, 'output.schema.json'), 'utf8'),
);
const shape = new Ajv({ allErrors: true, strict: false }).compile(schema);
const input = (): UnderstandingInput => ({
  sources: [{ id: 'activity', kind: 'fixed_answer', text: 'יועץ משכנתאות' }],
  askedQuestions: [],
  clarificationBudgetRemaining: 2,
  userDeferred: false,
});
const result = (): any => ({
  status: 'ready',
  summary: 'ייעוץ משכנתאות.',
  facts: [
    {
      id: 'f1',
      dimension: 'activity',
      value: 'ייעוץ משכנתאות',
      origin: 'explicit',
      evidence: [{ sourceId: 'activity', quote: 'יועץ משכנתאות' }],
    },
  ],
  unknowns: [],
  issues: [],
  question: null,
});
const issue = () => ({
  id: 'i1',
  kind: 'ambiguity',
  description: 'תחום חסר',
  whyItMatters: 'לא ידוע השירות',
  evidence: [{ sourceId: 'activity', quote: 'יועץ משכנתאות' }],
});
const binding = () => ({
  ownerUid: 'synthetic-owner',
  businessNumber: 'synthetic-business',
  snapshotVersion: 'v1',
});
const response = (output: unknown, status = 'completed') =>
  new Response(
    JSON.stringify({
      id: 'synthetic-response',
      status,
      usage: { input_tokens: 12, output_tokens: 20, total_tokens: 32 },
      output: [
        {
          type: 'message',
          status: 'completed',
          content: [{ type: 'output_text', text: JSON.stringify(output) }],
        },
      ],
    }),
    { status: 200 },
  );
describe('experimental business understanding boundary', () => {
  it('rejects extra evaluation labels and duplicate source IDs before any request', () => {
    expect(() =>
      validateUnderstandingInput({ ...input(), expected: 'ready' }),
    ).toThrow('INVALID_INPUT');
    const value = input();
    value.sources.push(value.sources[0]);
    expect(() => validateUnderstandingInput(value)).toThrow('INVALID_SOURCE');
  });
  it('accepts exact evidence but refuses invented or foreign-source evidence', () => {
    expect(validateUnderstandingOutput(result(), input(), shape).status).toBe(
      'ready',
    );
    const raw = result();
    raw.facts[0].evidence[0].quote = 'יועץ בטיחות';
    expect(() => validateUnderstandingOutput(raw, input(), shape)).toThrow(
      'EVIDENCE_NOT_IN_INPUT',
    );
    raw.facts[0].evidence[0] = {
      sourceId: 'foreign-business',
      quote: 'יועץ משכנתאות',
    };
    expect(() => validateUnderstandingOutput(raw, input(), shape)).toThrow(
      'EVIDENCE_NOT_IN_INPUT',
    );
  });
  it('rejects duplicate IDs and broken question links', () => {
    const raw = result();
    raw.facts.push(raw.facts[0]);
    expect(() => validateUnderstandingOutput(raw, input(), shape)).toThrow(
      'DUPLICATE_FACT_ID',
    );
    raw.facts.pop();
    raw.status = 'clarification_needed';
    raw.issues = [issue()];
    raw.question = { text: 'באיזה תחום?', issueIds: ['missing'] };
    expect(() => validateUnderstandingOutput(raw, input(), shape)).toThrow(
      'UNKNOWN_QUESTION_ISSUE',
    );
  });
  it('does not accept a question with ready, a deferral or exhausted budget', () => {
    const raw = result();
    raw.question = { text: 'באיזה תחום?', issueIds: ['i1'] };
    expect(() => validateUnderstandingOutput(raw, input(), shape)).toThrow(
      'OUTPUT_SCHEMA_INVALID',
    );
    raw.status = 'clarification_needed';
    raw.issues = [issue()];
    expect(() =>
      validateUnderstandingOutput(
        raw,
        { ...input(), userDeferred: true },
        shape,
      ),
    ).toThrow('QUESTION_NOT_ALLOWED');
    expect(() =>
      validateUnderstandingOutput(
        raw,
        { ...input(), clarificationBudgetRemaining: 0 },
        shape,
      ),
    ).toThrow('QUESTION_NOT_ALLOWED');
  });
  it('keeps unresolved distinct from ready and does not allow premature stopping', () => {
    const raw = { ...result(), status: 'unresolved', issues: [issue()] };
    expect(() => validateUnderstandingOutput(raw, input(), shape)).toThrow(
      'UNRESOLVED_WITHOUT_STOP_REASON',
    );
    expect(
      validateUnderstandingOutput(
        raw,
        { ...input(), userDeferred: true },
        shape,
      ).status,
    ).toBe('unresolved');
  });
  it('rejects an exact repeated question without pretending to detect semantic repetition', () => {
    const raw = {
      ...result(),
      status: 'clarification_needed',
      issues: [issue()],
      question: { text: 'באיזה תחום?', issueIds: ['i1'] },
    };
    expect(() =>
      validateUnderstandingOutput(
        raw,
        {
          ...input(),
          askedQuestions: ['באיזה תחום?'],
          clarificationBudgetRemaining: 1,
        },
        shape,
      ),
    ).toThrow('REPEATED_QUESTION');
  });
  it('retains all conditions locally while adapting the transport schema', () => {
    const transport: any = understandingTransportSchema(schema);
    expect(transport.allOf).toBeUndefined();
    expect(schema.allOf).toHaveLength(3);
    expect(transport.additionalProperties).toBe(false);
    expect(transport.properties.status.type).toBe('string');
    expect(JSON.stringify(transport)).not.toContain('uniqueItems');
    expect(
      schema.properties.question.anyOf[1].properties.issueIds.uniqueItems,
    ).toBe(true);
    expect(transport.properties.summary.minLength).toBeUndefined();
    expect(schema.properties.summary.minLength).toBe(1);
  });
  it('sends only instructions and intake input, with no tools or storage', async () => {
    const fetchMock = jest.fn(async (_url: unknown, _init: any) =>
      response(result()),
    );
    const model = new BusinessUnderstandingModel(
      { instructions: 'trusted instructions', schema, validateShape: shape },
      {
        fetch: fetchMock as any,
        model: () => 'test-model',
        key: () => 'test-key',
      },
    );
    const value = await model.analyze(input(), binding(), binding);
    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(request.store).toBe(false);
    expect(request.tools).toBeUndefined();
    expect(request.input).toEqual([
      { role: 'system', content: 'trusted instructions' },
      { role: 'user', content: JSON.stringify(input()) },
    ]);
    expect(value.output.status).toBe('ready');
    expect(value.usage?.totalTokens).toBe(32);
  });
  it('rejects a stale owner/business/version before sending', async () => {
    const fetchMock = jest.fn();
    const model = new BusinessUnderstandingModel(
      { instructions: 'test', schema, validateShape: shape },
      { fetch: fetchMock, model: () => 'test-model', key: () => 'test-key' },
    );
    await expect(
      model.analyze(input(), binding(), () => ({
        ...binding(),
        businessNumber: 'other',
      })),
    ).rejects.toThrow('STALE_ANALYSIS_CONTEXT');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('rejects a response after the input binding changes', async () => {
    const current = binding();
    const fetchMock = jest.fn(async () => {
      current.snapshotVersion = 'v2';
      return response(result());
    });
    const model = new BusinessUnderstandingModel(
      { instructions: 'test', schema, validateShape: shape },
      {
        fetch: fetchMock as any,
        model: () => 'test-model',
        key: () => 'test-key',
      },
    );
    await expect(
      model.analyze(input(), binding(), () => current),
    ).rejects.toThrow('STALE_ANALYSIS_CONTEXT');
  });
  it('rejects incomplete/refused outputs without treating them as analysis', async () => {
    const fetchMock = jest.fn(async () => response(result(), 'incomplete'));
    const model = new BusinessUnderstandingModel(
      { instructions: 'test', schema, validateShape: shape },
      {
        fetch: fetchMock as any,
        model: () => 'test-model',
        key: () => 'test-key',
      },
    );
    await expect(model.analyze(input(), binding(), binding)).rejects.toThrow(
      'MODEL_INCOMPLETE',
    );
  });
  it('does not retry HTTP failures', async () => {
    const fetchMock = jest.fn(async () => new Response('{}', { status: 429 }));
    const model = new BusinessUnderstandingModel(
      { instructions: 'test', schema, validateShape: shape },
      {
        fetch: fetchMock as any,
        model: () => 'test-model',
        key: () => 'test-key',
      },
    );
    await expect(model.analyze(input(), binding(), binding)).rejects.toThrow(
      'MODEL_HTTP_429',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
