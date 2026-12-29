import {
  PREVIEW_INSTRUCTIONS,
  MAP_PURPOSE_INSTRUCTIONS,
  CONNECTION_INSTRUCTIONS,
} from './preview.domain';
import { bulkInstructions } from './bulk-preview.domain';
import { ACTIVITY_MAP_INSTRUCTIONS } from './activity-map.domain';
import { ClassificationTelemetry } from '../auto-classification/classification-telemetry';
import { PurposePreviewModel } from './preview.model';
import { createQuotaFetch } from '../ai-quota/openai-fetch';
jest.mock('../ai-quota/openai-fetch', () => ({ createQuotaFetch: jest.fn() }));
jest.mock('../agent-harness/agent-model.config', () => ({
  getAgentModelId: () => 'test-model',
}));
const input = {
  sources: [
    { id: 'profile:activity', text: 'עריכה לשונית' },
    { id: 'transaction', text: 'מנוי תוכנת עריכה' },
  ],
  amount: -118,
  currency: 'ILS',
};
it('keeps the working-home assumption and insurance distinction in single and bulk prompts', () => {
  for (const prompt of [PREVIEW_INSTRUCTIONS, bulkInstructions(input, true), bulkInstructions(input, 'grounded')]) {
    expect(prompt).toContain('without a second address question');
    expect(prompt).toContain('concrete evidence of a different property');
    expect(prompt).toContain('איזה ביטוח זה');
    expect(prompt).toContain('ביטוח רכב');
  }
});
const decision = () => ({
  purpose: 'business',
  reason: 'תוכנה לפעילות העריכה',
  question: null,
  missingInformation: [],
  evidence: [
    { sourceId: 'profile:activity', quote: 'עריכה לשונית' },
    { sourceId: 'transaction', quote: 'מנוי תוכנת עריכה' },
  ],
});
const response = (d: any = decision()) => ({
  ok: true,
  json: async () => ({
    status: 'completed',
    output: [
      {
        type: 'message',
        status: 'completed',
        content: [{ type: 'output_text', text: JSON.stringify(d) }],
      },
    ],
  }),
});
describe('purpose preview shared model transport', () => {
  const oldCap = process.env.AGENT_MAX_OUTPUT_TOKENS,
    oldKey = process.env.OPENAI_API_KEY;
  beforeEach(() => {
    process.env.AGENT_MAX_OUTPUT_TOKENS = '1800';
    process.env.OPENAI_API_KEY = 'synthetic-test-key';
    jest.clearAllMocks();
  });
  afterEach(() => {
    if (oldCap === undefined) delete process.env.AGENT_MAX_OUTPUT_TOKENS;
    else process.env.AGENT_MAX_OUTPUT_TOKENS = oldCap;
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = oldKey;
  });
  it.each(['insufficient_quota', 'rate_limit_exceeded', 'private data'])(
    'keeps HTTP failure semantics and logs only approved provider codes (%s)', async code => {
      const info = jest.spyOn(console, 'info').mockImplementation(() => {});
      const fetch = jest.fn(async () => ({
        ok: false, status: 429,
        json: async () => ({ error: { code, message: 'secret answer' } }),
      }));
      (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
      const trace = new ClassificationTelemetry('background');
      try {
        await expect(trace.run(() => new PurposePreviewModel().decide(input, async () => {})))
          .rejects.toMatchObject({ message: 'PREVIEW_MODEL_UNAVAILABLE', providerHttpStatus: 429 });
        expect(fetch).toHaveBeenCalledTimes(1);
        const events = info.mock.calls.map(([line]) => JSON.parse(line));
        expect(events).toContainEqual(expect.objectContaining({
          phase: 'provider.error', status: 429, code: code === 'private data' ? 'unknown' : code,
        }));
        expect(JSON.stringify(events)).not.toMatch(/secret answer|private data|synthetic-test-key|עריכה/);
      } finally { info.mockRestore(); }
    },
  );
  it('uses shared quota, guarded context checks, strict output and store:false', async () => {
    const fetch = jest.fn(async (..._args: any[]) => response());
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    const live = jest.fn(async () => {});
    const result = await new PurposePreviewModel().decide(input, live);
    expect(result.purpose).toBe('business');
    expect(createQuotaFetch).toHaveBeenCalledWith('interactive', {
      beforeSend: live,
    });
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.input[0]).toEqual({
      role: 'system',
      content: PREVIEW_INSTRUCTIONS,
    });
    expect(body.store).toBe(false);
    expect(body.max_output_tokens).toBe(1800);
    expect(body.text.format.strict).toBe(true);
    expect(live).toHaveBeenCalledTimes(2);
  });
  it('passes the activity map as data while preserving original citation validation', async () => {
    const fetch = jest.fn(async (..._args: any[]) =>
      response({
        ...decision(),
        connection: {
          supplierKind: 'תוכנה',
          supplierKnowledge: 'recognized',
          resourceLinks: [
            {
              resource: 'תוכנת עבודה',
              mapResourceIndex: null,
              activityIds: [],
              activityFit: 'ordinary',
              explanation: 'תמיכה בעבודה',
            },
          ],
          accountInfluence: 'לא נמסר אופי חשבון',
          decisiveInformation: 'תוכנה לפעילות העריכה',
        },
      }),
    );
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    const map = {
      summary: 'עריכה',
      offerings: [],
      activities: [],
      operatingContext: [],
      resources: [],
      unknowns: [],
    };
    await new PurposePreviewModel().decide(
      { ...input, activityMap: map },
      async () => {},
    );
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.input[0].content).toBe(
      PREVIEW_INSTRUCTIONS +
        '\n' +
        MAP_PURPOSE_INSTRUCTIONS +
        '\n' +
        CONNECTION_INSTRUCTIONS,
    );
    expect(JSON.parse(body.input[1].content).activityMap).toEqual(map);
    expect(body.text.format.schema.required).toContain('connection');
    expect(Object.keys(body.text.format.schema.properties)[0]).toBe(
      'connection',
    );
  });
  it('requests a nullable mapped name and returns the canonical map label to the existing UI', async () => {
    const raw = {
      ...decision(),
      connection: {
        supplierKind: 'תוכנה',
        supplierKnowledge: 'recognized',
        resourceLinks: [
          {
            resource: null,
            mapResourceIndex: 0,
            activityIds: ['a1'],
            activityFit: 'ordinary',
            explanation: 'תומך בעריכה',
          },
        ],
        accountInfluence: 'עסקי',
        decisiveInformation: 'תוכנת עבודה',
      },
    };
    const fetch = jest.fn(async (..._args: any[]) => response(raw));
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    const map = {
      summary: 'עריכה',
      offerings: [],
      operatingContext: [],
      unknowns: [],
      activities: [
        {
          id: 'a1',
          label: 'עריכה',
          basis: 'stated' as const,
          offeringIds: ['s1'],
          explanation: 'עריכה',
          evidence: [{ sourceId: 'profile:activity', quote: 'עריכה לשונית' }],
        },
      ],
      resources: [
        {
          label: 'תוכנות עריכה',
          activityIds: ['a1'],
          contextIds: [],
          conditions: [],
          explanation: 'תמיכה בעריכה',
        },
      ],
    };
    const result = await new PurposePreviewModel().decide(
      { ...input, activityMap: map },
      async () => {},
    );
    expect(result.connection!.resourceLinks[0].resource).toBe('תוכנות עריכה');
    expect(result.purpose).toBe('business');
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(
      body.text.format.schema.properties.connection.properties.resourceLinks
        .items.anyOf[0].properties.resource,
    ).toEqual({ type: 'null' });
  });
  it('keeps the prior mapped contract as an isolated diagnostic baseline using the same map', async () => {
    const fetch = jest.fn(async (..._args: any[]) => response());
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    const map = {
      summary: 'בדיקה',
      offerings: [],
      activities: [],
      operatingContext: [],
      resources: [],
      unknowns: [],
    };
    await new PurposePreviewModel().decideLegacy(
      { ...input, activityMap: map },
      async () => {},
    );
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.input[0].content).toBe(
      PREVIEW_INSTRUCTIONS + '\n' + MAP_PURPOSE_INSTRUCTIONS,
    );
    expect(JSON.parse(body.input[1].content).activityMap).toEqual(map);
    expect(body.text.format.schema.required).not.toContain('connection');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('uses a separate strict profile-only map request and never a classification schema', async () => {
    const map = {
      summary: 'עריכה לשונית',
      offerings: [
        {
          id: 's1',
          label: 'עריכה לשונית',
          basis: 'stated',
          explanation: 'שירות שנמסר',
          evidence: [{ sourceId: 'profile:activity', quote: 'עריכה לשונית' }],
        },
      ],
      operatingContext: [],
      activities: [
        {
          id: 'a1',
          label: 'עריכת טקסטים',
          offeringIds: ['s1'],
          basis: 'stated',
          explanation: 'פעילות שנמסרה',
          evidence: [{ sourceId: 'profile:activity', quote: 'עריכה לשונית' }],
        },
      ],
      resources: [],
      unknowns: [],
    };
    const fetch = jest.fn(async (..._args: any[]) => response(map));
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    const sources = [input.sources[0]],
      live = jest.fn(async () => {});
    const result = await new PurposePreviewModel().activityMap(
      sources,
      ['workplace'],
      live,
    );
    expect(result.activities[0].basis).toBe('stated');
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.text.format.name).toBe('business_activity_map');
    expect(body.input[0]).toEqual({
      role: 'system',
      content: ACTIVITY_MAP_INSTRUCTIONS,
    });
    expect(body.store).toBe(false);
    expect(JSON.parse(body.input[1].content)).toEqual({
      sources,
      missingProfile: ['workplace'],
    });
    expect(body.input[1].content).not.toContain('transaction');
    expect(body.max_output_tokens).toBe(1800);
  });
  it('does not retry a failed provider request or accept invented supporting quotes', async () => {
    const fetch = jest.fn(async () => ({ ok: false }));
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    await expect(
      new PurposePreviewModel().decide(input, async () => {}),
    ).rejects.toThrow('UNAVAILABLE');
    expect(fetch).toHaveBeenCalledTimes(1);
    (createQuotaFetch as jest.Mock).mockReturnValue(async () =>
      response({
        ...decision(),
        evidence: [{ sourceId: 'transaction', quote: 'הוצאה עסקית בוודאות' }],
      }),
    );
    await expect(
      new PurposePreviewModel().decide(input, async () => {}),
    ).rejects.toThrow('UNGROUNDED');
  });
  it('does not use incomplete output as a proposed classification', async () => {
    (createQuotaFetch as jest.Mock).mockReturnValue(async () => ({
      ok: true,
      json: async () => ({ status: 'incomplete', output: [] }),
    }));
    await expect(
      new PurposePreviewModel().decide(input, async () => {}),
    ).rejects.toThrow('INCOMPLETE');
  });
  it('requests a strict catalog ID and resolves canonical category names without a second model call', async () => {
    const catalog = [
      {
        subCategoryId: 11,
        categoryId: 2,
        categoryName: 'עסק',
        subCategoryName: 'תוכנות',
        isPrivate: false,
        mappingStatus: 'ready' as const,
        reportScope: 'pnl',
      },
    ];
    const classification = {
      status: 'selected',
      subCategoryId: 11,
      reason: 'תוכנה לעבודה',
      question: null,
      missingInformation: [],
    };
    const fetch = jest.fn(async (..._args: any[]) =>
      response({ ...decision(), classification }),
    );
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    const result = await new PurposePreviewModel().decide(
      { ...input, catalog },
      async () => {},
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.classification?.categoryName).toBe('עסק');
    expect(result.classification?.subCategoryId).toBe(11);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.text.format.schema.required).toContain('classification');
    expect(
      body.text.format.schema.properties.classification.properties.subCategoryId
        .anyOf[0].enum,
    ).toEqual([11]);
    expect(JSON.parse(body.input[1].content).catalog).toEqual([
      {
        subCategoryId: 11,
        label: 'עסק/תוכנות',
        isPrivate: false,
        reportScope: 'pnl',
      },
    ]);
  });
  it('does not turn an unavailable or forged catalog ID into a fallback category', async () => {
    const catalog = [
      {
        subCategoryId: 11,
        categoryId: 2,
        categoryName: 'עסק',
        subCategoryName: 'תוכנות',
        isPrivate: false,
        mappingStatus: 'ready' as const,
        reportScope: 'pnl',
      },
    ];
    (createQuotaFetch as jest.Mock).mockReturnValue(async () =>
      response({
        ...decision(),
        classification: {
          status: 'selected',
          subCategoryId: 999,
          reason: 'תוכנה',
          question: null,
          missingInformation: [],
        },
      }),
    );
    await expect(
      new PurposePreviewModel().decide({ ...input, catalog }, async () => {}),
    ).rejects.toThrow('CATEGORY_PURPOSE_MISMATCH');
  });
  it('sends an entire group in one metered provider call with one shared profile and exact row validation', async () => {
    const entries = [
      { id: 1, input },
      {
        id: 2,
        input: {
          ...input,
          sources: [input.sources[0], { id: 'transaction', text: 'ספק שני' }],
        },
      },
    ];
    const fetch = jest.fn(async (..._args: any[]) =>
      response({
        results: [
          { id: 1, decision: decision() },
          {
            id: 2,
            decision: {
              ...decision(),
              evidence: [
                { sourceId: 'profile:activity', quote: 'עריכה לשונית' },
                { sourceId: 'transaction', quote: 'ספק שני' },
              ],
            },
          },
        ],
      }),
    );
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    const live = jest.fn(async () => {});
    const result = await new PurposePreviewModel().decideMany(entries, live);
    expect(result).toHaveLength(2);
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetch.mock.calls[0][1].body),
      sent = JSON.parse(body.input[1].content);
    expect(sent.profile).toEqual([input.sources[0]]);
    expect(sent.transactions).toHaveLength(2);
    expect(
      sent.transactions.every((t) =>
        t.sources.every((s) => !s.id.startsWith('profile:')),
      ),
    ).toBe(true);
    expect(body.store).toBe(false);
    expect(body.text.format.schema.properties.results.maxItems).toBe(2);
    expect(body.max_output_tokens).toBe(1800);
    expect(live).toHaveBeenCalledTimes(2);
  });
  it('compares the compact shape with the unchanged baseline and keeps row validation', async () => {
    const catalog = [{
      subCategoryId: 11, categoryId: 2, categoryName: 'עסק',
      subCategoryName: 'תוכנות', isPrivate: false,
      mappingStatus: 'ready' as const, reportScope: 'pnl',
    }];
    const activityMap = {
      summary: 'עריכה', offerings: [], activities: [], operatingContext: [],
      resources: [], unknowns: [],
    };
    const entries = [1, 2, 3, 4, 5, 6].map(id => ({ id, input: { ...input, activityMap, catalog } }));
    const good = {
      purpose: 'business', subCategoryId: 11, reason: 'תוכנה לעריכה',
      evidence: decision().evidence, question: null,
    };
    const compactRows = [
      good,
      { ...good, subCategoryId: null, question: 'האם זו תוכנה או ציוד?' },
      { ...good, subCategoryId: 999 },
      { ...good, evidence: [{ sourceId: 'transaction', quote: 'טקסט שלא נשלח' }] },
      { ...good, purpose: 'clarify', subCategoryId: null },
      { ...good, question: 'למה שימש המנוי?' },
    ];
    const fetch = jest.fn(async (..._args: any[]) => response({
      results: compactRows.map((decision, index) => ({ id: index + 1, decision })),
    }));
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    const model = new PurposePreviewModel();
    const live = async () => {};
    const coordinator = {} as import('../ai-quota/openai-quota').OpenAiQuotaCoordinator;
    await model.decideMany(entries, live);
    await model.decideMany(entries, live, undefined, { compact: false, coordinator });
    const rows = await model.decideMany(entries, live, undefined, { compact: true, coordinator });
    const [production, baseline, compact] = fetch.mock.calls.map(
      ([, request]) => JSON.parse(request.body),
    );
    expect(baseline).toEqual(production);
    expect(compact.input[1]).toEqual(baseline.input[1]);
    expect(compact.input[0].content).not.toContain('Return connection BEFORE final purpose');
    expect(compact.input[0].content).not.toContain('missingInformation');
    expect(compact.text.format.strict).toBe(true);
    expect(compact.text.format.schema.properties.results.items.properties.decision.required)
      .toEqual(['purpose', 'subCategoryId', 'reason', 'evidence', 'question']);
    expect(rows[0].decision?.classification).toMatchObject({ status: 'selected', subCategoryId: 11 });
    expect(rows[1].decision?.classification).toMatchObject({ status: 'clarify', question: 'האם זו תוכנה או ציוד?' });
    expect(rows.slice(2).map(row => row.error)).toEqual([
      'CATEGORY_PURPOSE_MISMATCH', 'UNGROUNDED_PREVIEW_EVIDENCE',
      'INCONSISTENT_PREVIEW_OUTPUT', 'INVALID_COMPACT_DECISION',
    ]);
    expect(createQuotaFetch).toHaveBeenNthCalledWith(1, 'interactive', { beforeSend: live });
    expect(createQuotaFetch).toHaveBeenNthCalledWith(3, 'interactive', { beforeSend: live, coordinator });
  });
  it('retains validated rows and flags borrowed evidence without accepting the invalid row or retrying', async () => {
    const entries = [
      { id: 1, input },
      {
        id: 2,
        input: {
          ...input,
          sources: [input.sources[0], { id: 'transaction', text: 'ספק שני' }],
        },
      },
    ];
    const fetch = jest.fn(async () =>
      response({
        results: [
          { id: 1, decision: decision() },
          { id: 2, decision: decision() },
        ],
      }),
    );
    (createQuotaFetch as jest.Mock).mockReturnValue(fetch);
    const result = await new PurposePreviewModel().decideMany(
      entries,
      async () => {},
    );
    expect(result[0].decision?.purpose).toBe('business');
    expect(result[1].error).toBe('UNGROUNDED_PREVIEW_EVIDENCE');
    expect(result[1].decision).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
