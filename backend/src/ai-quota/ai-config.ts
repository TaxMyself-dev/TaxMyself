/** Runtime-only configuration. No model defaults or key-based quota inference. */
export type Environment = Record<string, string | undefined>;
export function required(name: string, env: Environment = process.env): string {
  const value = env[name];
  if (!value || value.trim() !== value)
    throw new Error('AI_CONFIG_REQUIRED: ' + name);
  return value;
}
export function positive(name: string, env: Environment = process.env): number {
  const value = required(name, env);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(+value) || +value < 1)
    throw new Error('AI_CONFIG_POSITIVE_INTEGER: ' + name);
  return +value;
}
export function modelId(value: string, name: string): string {
  if (
    typeof value !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(value)
  )
    throw new Error('AI_CONFIG_MODEL: ' + name);
  return value;
}
export const agentModel = (env: Environment = process.env): string =>
  modelId(required('AGENT_MODEL', env), 'AGENT_MODEL');
export interface OpenAiQuotaProfile {
  group: string;
  models: string[];
  rpm: number;
  tpm: number;
  ipm: number;
  headroomPercent: number;
  /** Responses and Chat Completions reserve the greater of estimated input and output cap. */
  tokenRule: 'max_input_output';
}
export function openAiProfiles(
  env: Environment = process.env,
): OpenAiQuotaProfile[] {
  let profiles: OpenAiQuotaProfile[];
  try {
    profiles = JSON.parse(required('OPENAI_QUOTA_PROFILES', env));
  } catch {
    throw new Error('AI_CONFIG_JSON: OPENAI_QUOTA_PROFILES');
  }
  if (!Array.isArray(profiles) || !profiles.length)
    throw new Error('AI_CONFIG_EMPTY: OPENAI_QUOTA_PROFILES');
  const models = new Set<string>(),
    groups = new Set<string>();
  for (const p of profiles) {
    if (
      !p ||
      typeof p.group !== 'string' ||
      !/^[a-zA-Z0-9._:-]{1,90}$/.test(p.group) ||
      groups.has(p.group.toLowerCase()) ||
      !Array.isArray(p.models) ||
      !p.models.length ||
      p.tokenRule !== 'max_input_output' ||
      ![p.rpm, p.tpm, p.ipm].every((n) => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(p.headroomPercent) ||
      p.headroomPercent < 0 ||
      p.headroomPercent >= 100
    )
      throw new Error('AI_CONFIG_PROFILE: OPENAI_QUOTA_PROFILES');
    groups.add(p.group.toLowerCase());
    for (const model of p.models) {
      modelId(model, 'OPENAI_QUOTA_PROFILES.models');
      if (models.has(model))
        throw new Error('AI_CONFIG_DUPLICATE_MODEL: ' + model);
      models.add(model);
    }
  }
  return profiles;
}
export function openAiProfile(
  model: string,
  env: Environment = process.env,
): OpenAiQuotaProfile {
  const profile = openAiProfiles(env).find((p) => p.models.includes(model));
  if (!profile) throw new Error('AI_CONFIG_QUOTA_MODEL_UNMAPPED: ' + model);
  return profile;
}
