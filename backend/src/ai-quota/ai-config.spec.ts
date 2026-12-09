import { agentModel, openAiProfile, openAiProfiles } from './ai-config';
import { capacityProfile } from '../document-ai/document-ai.capacity';
const pools = [
  {
    group: 'shared-luna',
    models: ['gpt-6-luna', 'frozen-model'],
    rpm: 5000,
    tpm: 2000000,
    ipm: 50000,
    headroomPercent: 10,
    tokenRule: 'max_input_output',
  },
  {
    group: 'separate-mini',
    models: ['gpt-4.1-mini'],
    rpm: 30,
    tpm: 10000,
    ipm: 100,
    headroomPercent: 10,
    tokenRule: 'max_input_output',
  },
];
export const env: any = {
  DOCUMENT_AI_PROVIDER: 'anthropic',
  DOCUMENT_AI_MAX_CONCURRENCY: '4',
  AGENT_MODEL: 'chat-model',
  OPENAI_QUOTA_PROFILES: JSON.stringify(pools),
  DOCUMENT_AI_ANTHROPIC_MODEL: 'claude-sonnet-4-6',
  DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP: 'sonnet-4x',
  DOCUMENT_AI_ANTHROPIC_RPM: '10000',
  DOCUMENT_AI_ANTHROPIC_ITPM: '10000000',
  DOCUMENT_AI_ANTHROPIC_OTPM: '2000000',
  DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT: '10',
  DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS: '5000',
  DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS: '5000',
  DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS: '8192',
  DOCUMENT_AI_OPENAI_MODEL: 'gpt-6-luna',
  DOCUMENT_AI_OPENAI_LIMIT_GROUP: 'shared-luna',
  DOCUMENT_AI_OPENAI_PDF_PAGE_TOKENS: '6000',
  DOCUMENT_AI_OPENAI_IMAGE_TOKENS: '7000',
  DOCUMENT_AI_OPENAI_MAX_OUTPUT_TOKENS: '4096',
};
describe('runtime AI configuration', () => {
  it('switches the complete profile using only the provider', () => {
    expect(capacityProfile(env)).toMatchObject({
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      concurrency: 4,
      rpm: 9000,
      itpm: 9000000,
      otpm: 1800000,
      maxOutputTokens: 8192,
    });
    expect(
      capacityProfile({ ...env, DOCUMENT_AI_PROVIDER: 'openai' }),
    ).toMatchObject({
      provider: 'openai',
      model: 'gpt-6-luna',
      concurrency: 4,
      tpm: 2000000,
      itpm: 0,
      otpm: 0,
      pdfPageTokens: 6000,
      imageTokens: 7000,
      maxOutputTokens: 4096,
    });
  });
  it('reads runtime agent/OCR models independently without a compiled default', () => {
    expect(agentModel(env)).toBe('chat-model');
    expect(agentModel({ ...env, AGENT_MODEL: 'changed' })).toBe('changed');
    expect(
      capacityProfile({
        ...env,
        DOCUMENT_AI_PROVIDER: 'openai',
        DOCUMENT_AI_OPENAI_MODEL: 'frozen-model',
      }).model,
    ).toBe('frozen-model');
  });
  it.each([
    'AGENT_MODEL',
    'DOCUMENT_AI_PROVIDER',
    'DOCUMENT_AI_OPENAI_MODEL',
    'DOCUMENT_AI_OPENAI_LIMIT_GROUP',
    'DOCUMENT_AI_OPENAI_MAX_OUTPUT_TOKENS',
    'OPENAI_QUOTA_PROFILES',
  ])('fails clearly on missing %s', (name) => {
    const missing = {
      ...env,
      DOCUMENT_AI_PROVIDER: 'openai',
      [name]: undefined,
    };
    expect(() =>
      name === 'AGENT_MODEL' ? agentModel(missing) : capacityProfile(missing),
    ).toThrow(/AI_CONFIG/);
  });
  it('does not silently use a legacy provider or unscoped model', () => {
    expect(() =>
      capacityProfile({ ...env, DOCUMENT_AI_PROVIDER: 'agent' }),
    ).toThrow('DOCUMENT_AI_PROVIDER');
    expect(() =>
      capacityProfile({
        ...env,
        DOCUMENT_AI_ANTHROPIC_MODEL: undefined,
        DOCUMENT_AI_MODEL: 'claude-old',
      }),
    ).toThrow('DOCUMENT_AI_ANTHROPIC_MODEL');
  });
  it('requires explicit unique model membership and matching OCR group', () => {
    expect(openAiProfile('gpt-4.1-mini', env).group).toBe('separate-mini');
    expect(() => openAiProfile('unknown', env)).toThrow('UNMAPPED');
    expect(() =>
      openAiProfiles({
        ...env,
        OPENAI_QUOTA_PROFILES: JSON.stringify([
          ...pools,
          { ...pools[0], group: 'duplicate' },
        ]),
      }),
    ).toThrow('DUPLICATE_MODEL');
    expect(() =>
      capacityProfile({
        ...env,
        DOCUMENT_AI_PROVIDER: 'openai',
        DOCUMENT_AI_OPENAI_LIMIT_GROUP: 'wrong',
      }),
    ).toThrow('MISMATCH');
  });
  it.each(['0', '-1', 'Infinity', '1.5', ''])(
    'rejects an invalid output ceiling %s',
    (value) => {
      expect(() =>
        capacityProfile({
          ...env,
          DOCUMENT_AI_OPENAI_MAX_OUTPUT_TOKENS: value,
          DOCUMENT_AI_PROVIDER: 'openai',
        }),
      ).toThrow('DOCUMENT_AI_OPENAI_MAX_OUTPUT_TOKENS');
    },
  );
});

it.each([123, null, true])(
  'rejects non-string model IDs in quota JSON: %s',
  (model) => {
    const profiles = [
      {
        group: 'pool',
        models: [model],
        rpm: 10,
        tpm: 10000,
        ipm: 10,
        headroomPercent: 0,
        tokenRule: 'max_input_output',
      },
    ];
    expect(() =>
      openAiProfiles({ OPENAI_QUOTA_PROFILES: JSON.stringify(profiles) }),
    ).toThrow('AI_CONFIG_MODEL');
  },
);
