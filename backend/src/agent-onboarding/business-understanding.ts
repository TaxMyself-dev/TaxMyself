import { createHash } from 'node:crypto';
import { createQuotaFetch } from '../ai-quota/openai-fetch';
import { getAgentModelId } from '../agent-harness/agent-model.config';

export interface UnderstandingInput {
  sources: {
    id: string;
    kind: 'registration' | 'fixed_answer' | 'narrative' | 'clarification';
    text: string;
  }[];
  askedQuestions: string[];
  clarificationBudgetRemaining: number;
  userDeferred: boolean;
}
export interface UnderstandingBinding {
  ownerUid: string;
  businessNumber: string;
  snapshotVersion: string;
}
export interface UnderstandingOutput {
  answerCorrections?: {
    field: string;
    value: string;
    detail: string;
    evidence: Evidence[];
  }[];
  status: 'ready' | 'clarification_needed' | 'unresolved';
  summary: string;
  facts: {
    id: string;
    dimension: string;
    value: string;
    origin: 'explicit' | 'semantic_interpretation';
    state: 'supported' | 'disputed';
    evidence: Evidence[];
  }[];
  unknowns: string[];
  issues: {
    id: string;
    kind: 'ambiguity' | 'contradiction';
    factIds: string[];
    description: string;
    whyItMatters: string;
    evidence: Evidence[];
  }[];
  question: null | { text: string; issueIds: string[] };
}
export interface Evidence {
  sourceId: string;
  quote: string;
}
export class UnderstandingError extends Error {
  constructor(readonly code: string, readonly candidate?: unknown) {
    super(code);
  }
}
export const understandingHash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const keys = (value: object, allowed: string[]) =>
  Object.keys(value).every((k) => allowed.includes(k));
export function validateUnderstandingInput(raw: unknown): UnderstandingInput {
  const input = raw as UnderstandingInput;
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    !keys(input, [
      'sources',
      'askedQuestions',
      'clarificationBudgetRemaining',
      'userDeferred',
    ]) ||
    !Array.isArray(input.sources) ||
    !input.sources.length ||
    input.sources.length > 30 ||
    !Array.isArray(input.askedQuestions) ||
    input.askedQuestions.length > 2 ||
    !input.askedQuestions.every(
      (q) => typeof q === 'string' && q.trim() && q.length <= 1000,
    ) ||
    !Number.isInteger(input.clarificationBudgetRemaining) ||
    input.clarificationBudgetRemaining < 0 ||
    input.clarificationBudgetRemaining > 2 ||
    input.askedQuestions.length + input.clarificationBudgetRemaining > 2 ||
    typeof input.userDeferred !== 'boolean'
  )
    throw new UnderstandingError('INVALID_INPUT');
  const ids = new Set<string>();
  for (const source of input.sources) {
    if (
      !source ||
      !keys(source, ['id', 'kind', 'text']) ||
      typeof source.id !== 'string' ||
      !source.id ||
      source.id.length > 80 ||
      ids.has(source.id) ||
      !['registration', 'fixed_answer', 'narrative', 'clarification'].includes(
        source.kind,
      ) ||
      typeof source.text !== 'string' ||
      !source.text.trim() ||
      source.text.length > 4000
    )
      throw new UnderstandingError('INVALID_SOURCE');
    ids.add(source.id);
  }
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > 40000)
    throw new UnderstandingError('INPUT_TOO_LARGE');
  return input;
}
/** Full local contract is authoritative, including rules not supported in transport JSON Schema. */
export function validateUnderstandingOutput(
  raw: unknown,
  input: UnderstandingInput,
  shape: (raw: unknown) => boolean,
): UnderstandingOutput {
  if (!shape(raw)) throw new UnderstandingError('OUTPUT_SCHEMA_INVALID', raw);
  const output = raw as UnderstandingOutput;
  if (output.status === 'ready' && (output.issues.length || output.question))
    throw new UnderstandingError('READY_HAS_ISSUES', raw);
  if (output.status !== 'ready' && !output.issues.length)
    throw new UnderstandingError('MISSING_MATERIAL_ISSUE', raw);
  if (
    output.status === 'clarification_needed' &&
    (input.userDeferred ||
      input.clarificationBudgetRemaining === 0 ||
      !output.question)
  )
    throw new UnderstandingError('QUESTION_NOT_ALLOWED', raw);
  if (
    output.status === 'unresolved' &&
    ((!input.userDeferred && input.clarificationBudgetRemaining > 0) ||
      output.question)
  )
    throw new UnderstandingError('UNRESOLVED_WITHOUT_STOP_REASON', raw);
  const sources = new Map(input.sources.map((s) => [s.id, s.text]));
  const facts = new Set<string>(),
    issues = new Set<string>();
  const evidence = (items: Evidence[]) => {
    for (const item of items) {
      const text = sources.get(item.sourceId);
      if (!text || !item.quote.trim() || !text.includes(item.quote))
        throw new UnderstandingError('EVIDENCE_NOT_IN_INPUT', raw);
    }
  };
  for (const fact of output.facts) {
    if (facts.has(fact.id))
      throw new UnderstandingError('DUPLICATE_FACT_ID', raw);
    facts.add(fact.id);
    evidence(fact.evidence);
  }
  for (const issue of output.issues) {
    if (issues.has(issue.id) || facts.has(issue.id))
      throw new UnderstandingError('DUPLICATE_ISSUE_ID', raw);
    issues.add(issue.id);
    evidence(issue.evidence);
  }
  const byId = new Map(output.facts.map((f) => [f.id, f]));
  const disputed = new Set<string>();
  for (const issue of output.issues) {
    if (new Set(issue.factIds).size !== issue.factIds.length)
      throw new UnderstandingError('DUPLICATE_ISSUE_FACT', raw);
    if (issue.kind === 'ambiguity' && issue.factIds.length)
      throw new UnderstandingError('AMBIGUITY_LINKS_FACTS', raw);
    if (issue.kind === 'contradiction' && issue.factIds.length < 2)
      throw new UnderstandingError('CONTRADICTION_NEEDS_VARIANTS', raw);
    for (const id of issue.factIds) {
      const fact = byId.get(id);
      if (!fact) throw new UnderstandingError('UNKNOWN_ISSUE_FACT', raw);
      if (fact.state !== 'disputed')
        throw new UnderstandingError('CONTRADICTION_FACT_NOT_DISPUTED', raw);
      if (
        !fact.evidence.some((e) =>
          issue.evidence.some(
            (i) => i.sourceId === e.sourceId && i.quote.includes(e.quote),
          ),
        )
      )
        throw new UnderstandingError('DISPUTED_FACT_EVIDENCE_NOT_LINKED', raw);
      disputed.add(id);
    }
  }
  for (const fact of output.facts) {
    if (fact.state === 'disputed' && !disputed.has(fact.id))
      throw new UnderstandingError('ORPHAN_DISPUTED_FACT', raw);
  }
  if (output.question) {
    if (output.question.issueIds.some((id) => !issues.has(id)))
      throw new UnderstandingError('UNKNOWN_QUESTION_ISSUE', raw);
    const normalize = (text: string) =>
      text
        .normalize('NFKC')
        .replace(/[\s?!.,؟״׳:;]+/g, '')
        .trim();
    if (
      input.askedQuestions.some(
        (q) => normalize(q) === normalize(output.question!.text),
      )
    )
      throw new UnderstandingError('REPEATED_QUESTION', raw);
  }
  const corrected = new Set<string>();
  for (const correction of output.answerCorrections || []) {
    if (corrected.has(correction.field))
      throw new UnderstandingError('DUPLICATE_ANSWER_CORRECTION', raw);
    corrected.add(correction.field);
    evidence(correction.evidence);
    if (
      !correction.evidence.length ||
      correction.evidence.some(
        (e) =>
          input.sources.find((s) => s.id === e.sourceId)?.kind !==
          'clarification',
      )
    )
      throw new UnderstandingError('CORRECTION_REQUIRES_CLARIFICATION', raw);
    if (
      !output.facts.some(
        (f) =>
          f.state === 'supported' &&
          correction.evidence.every((e) =>
            f.evidence.some(
              (fe) => fe.sourceId === e.sourceId && fe.quote.includes(e.quote),
            ),
          ),
      )
    )
      throw new UnderstandingError('CORRECTION_NOT_IN_SUPPORTED_FACTS', raw);
  }
  return output;
}
/** Downstream experiment consumers receive only supported, undisputed facts. Not a classification approval. */
export function understandingSupportedFacts(output: UnderstandingOutput) {
  const linked = new Set(
    output.issues
      .filter((i) => i.kind === 'contradiction')
      .flatMap((i) => i.factIds),
  );
  return output.facts.filter(
    (f) => f.state === 'supported' && !linked.has(f.id),
  );
}
/** Transport supports the structural shape; the complete schema still runs locally. */
export function understandingTransportSchema(schema: Record<string, unknown>) {
  const value = JSON.parse(JSON.stringify(schema));
  const transport = (node: any): any => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(transport);
    const clean: any = {};
    for (const [key, item] of Object.entries(node)) {
      if (
        [
          '$schema',
          'title',
          'allOf',
          'uniqueItems',
          'minLength',
          'maxLength',
          'minItems',
          'maxItems',
        ].includes(key)
      )
        continue;
      clean[key] = transport(item);
    }
    if (clean.properties?.answerCorrections)
      clean.required = [...clean.required, 'answerCorrections'];
    if (clean.enum && !clean.type) clean.type = 'string';
    return clean;
  };
  return transport(value);
}
export interface UnderstandingContract {
  instructions: string;
  schema: Record<string, unknown>;
  validateShape: (raw: unknown) => boolean;
}
/** Shared analysis boundary, invoked by the experimental preview host without write tools. */
export class BusinessUnderstandingModel {
  constructor(
    private readonly contract: UnderstandingContract,
    private readonly options: {
      fetch?: typeof fetch;
      model?: () => string;
      key?: () => string | undefined;
      maxOutputTokens?: number;
      reportUsage?: (data: {
        usage: unknown;
        requestId?: string;
        model: string;
      }) => Promise<void>;
    } = {},
  ) {}
  async analyze(
    raw: unknown,
    binding: UnderstandingBinding,
    current: () => UnderstandingBinding | Promise<UnderstandingBinding>,
  ) {
    const input = JSON.parse(
      JSON.stringify(validateUnderstandingInput(raw)),
    ) as UnderstandingInput;
    if (
      !binding?.ownerUid ||
      !binding.businessNumber ||
      !binding.snapshotVersion
    )
      throw new UnderstandingError('BINDING_REQUIRED');
    const captured = { ...binding },
      inputHash = understandingHash(input);
    const live = async () => {
      const now = await current();
      if (
        !now ||
        now.ownerUid !== captured.ownerUid ||
        now.businessNumber !== captured.businessNumber ||
        now.snapshotVersion !== captured.snapshotVersion
      )
        throw new UnderstandingError('STALE_ANALYSIS_CONTEXT');
    };
    await live();
    const key = this.options.key
      ? this.options.key()
      : process.env.OPENAI_API_KEY;
    if (!key) throw new UnderstandingError('MODEL_NOT_CONFIGURED');
    const model = (this.options.model || getAgentModelId)();
    const maxOutputTokens = this.options.maxOutputTokens ?? 3500;
    if (
      !Number.isSafeInteger(maxOutputTokens) ||
      maxOutputTokens < 1 ||
      maxOutputTokens > 5000
    )
      throw new UnderstandingError('INVALID_OUTPUT_CAP');
    const requestFetch =
      this.options.fetch ||
      createQuotaFetch('background', { beforeSend: live });
    const response = await requestFetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      signal: AbortSignal.timeout(60000),
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        store: false,
        max_output_tokens: maxOutputTokens,
        reasoning: { effort: 'low' },
        input: [
          { role: 'system', content: this.contract.instructions },
          { role: 'user', content: JSON.stringify(input) },
        ],
        text: {
          format: {
            type: 'json_schema',
            name: 'business_understanding',
            strict: true,
            schema: understandingTransportSchema(this.contract.schema),
          },
        },
      }),
    });
    if (!response.ok) {
      let detail: any;
      try {
        detail = await response.json();
      } catch {}
      const safe = (v: unknown) =>
        typeof v === 'string' && /^[a-zA-Z0-9_.\[\]-]{1,180}$/.test(v)
          ? v
          : null;
      throw new UnderstandingError('MODEL_HTTP_' + response.status, {
        providerCode: safe(detail?.error?.code),
        providerParam: safe(detail?.error?.param),
        providerType: safe(detail?.error?.type),
      });
    }
    const body: any = await response.json();
    if (this.options.reportUsage)
      await this.options.reportUsage({
        usage: body.usage,
        requestId: body.id,
        model,
      });
    await live();
    const messages =
      body.output?.filter((item: any) => item.type === 'message') || [];
    if (
      body.status !== 'completed' ||
      body.error ||
      !messages.length ||
      messages.some(
        (m: any) =>
          m.status !== 'completed' ||
          !m.content?.length ||
          m.content.some((p: any) => p.type === 'refusal'),
      )
    )
      throw new UnderstandingError('MODEL_INCOMPLETE');
    const text = messages
      .flatMap((m: any) => m.content)
      .filter((p: any) => p.type === 'output_text')
      .map((p: any) => p.text || '')
      .join('');
    let candidate: unknown;
    try {
      candidate = JSON.parse(text);
    } catch {
      throw new UnderstandingError('MODEL_INVALID_JSON');
    }
    const output = validateUnderstandingOutput(
      candidate,
      input,
      this.contract.validateShape,
    );
    const usage = body.usage
      ? {
          inputTokens: body.usage.input_tokens ?? null,
          outputTokens: body.usage.output_tokens ?? null,
          totalTokens: body.usage.total_tokens ?? null,
        }
      : null;
    return {
      output,
      binding: captured,
      inputHash,
      instructionsHash: understandingHash(this.contract.instructions),
      schemaHash: understandingHash(this.contract.schema),
      modelFingerprint: understandingHash(model),
      requestId: typeof body.id === 'string' ? body.id : null,
      usage,
    };
  }
}
