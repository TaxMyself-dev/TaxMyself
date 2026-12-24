import {
  BulkEntry,
  assertBulkEntries,
  bulkInput,
  MAX_PREVIEW_INPUT_CHARS,
  bulkSchema,
  compactBulkSchema,
  groundedBulkSchema,
  validateMany,
  bulkInstructions,
} from './bulk-preview.domain';
import {
  CATEGORY_INSTRUCTIONS,
  categorySchema,
} from './category-preview.domain';
import { timed } from '../shared/performance-probe';
import { classificationDiagnostic, classificationDiagnosticError, classificationTelemetry } from '../auto-classification/classification-telemetry';
import {
  ActivityMap,
  ACTIVITY_MAP_INSTRUCTIONS,
  ACTIVITY_MAP_SCHEMA,
  validateActivityMap,
} from './activity-map.domain';
import { PreviewSource } from './preview.domain';
import { Injectable, Optional } from '@nestjs/common';
import { createQuotaFetch } from '../ai-quota/openai-fetch';
import type { OpenAiQuotaCoordinator } from '../ai-quota/openai-quota';
import { positive } from '../ai-quota/ai-config';
import { getAgentModelId } from '../agent-harness/agent-model.config';
import { AiCostsService, CostOwner } from '../ai-costs/ai-costs.service';
import { openAiUnits } from '../ai-costs/ai-costs.units';
import {
  PurposeInput,
  PREVIEW_INSTRUCTIONS,
  MAP_PURPOSE_INSTRUCTIONS,
  PURPOSE_SCHEMA,
  structuredPurposeSchema,
  CONNECTION_INSTRUCTIONS,
  validatePurpose,
} from './preview.domain';
@Injectable()
export class PurposePreviewModel {
  constructor(@Optional() private readonly costs?: AiCostsService) {}
  decide(input: PurposeInput, live: () => Promise<void>, owner?: CostOwner) {
    return this.decideVariant(input, live, owner, !!input.activityMap);
  }
  // Diagnostic baseline only. No HTTP/request mode can select this path.
  decideLegacy(
    input: PurposeInput,
    live: () => Promise<void>,
    owner?: CostOwner,
  ) {
    return this.decideVariant(input, live, owner, false);
  }
  private decideVariant(
    input: PurposeInput,
    live: () => Promise<void>,
    owner: CostOwner | undefined,
    structured: boolean,
  ) {
    const baseSchema = structured
      ? structuredPurposeSchema(input.activityMap!)
      : PURPOSE_SCHEMA;
    const schema = input.catalog
      ? {
          ...baseSchema,
          required: [...baseSchema.required, 'classification'],
          properties: {
            ...baseSchema.properties,
            classification: categorySchema(input.catalog),
          },
        }
      : baseSchema;
    return this.structured(
      input.catalog
        ? {
            ...input,
            catalog: input.catalog.map((o) => ({
              subCategoryId: o.subCategoryId,
              label: o.categoryName + '/' + o.subCategoryName,
              isPrivate: o.isPrivate,
              reportScope: o.reportScope,
            })),
          }
        : input,
      live,
      owner,
      {
        instructions:
          (input.catalog
            ? PREVIEW_INSTRUCTIONS.replace(
                'not a determination of accounting category, legal deductibility or VAT',
                'a purpose and catalog-category proposal, not a determination of legal deductibility or VAT',
              )
            : PREVIEW_INSTRUCTIONS) +
          (input.activityMap ? '\n' + MAP_PURPOSE_INSTRUCTIONS : '') +
          (structured ? '\n' + CONNECTION_INSTRUCTIONS : '') +
          (input.catalog ? '\n' + CATEGORY_INSTRUCTIONS : ''),
        schema,
        name: structured
          ? 'transaction_purpose_connection_preview'
          : 'transaction_purpose_preview',
        operation: structured
          ? 'purpose_connection_preview'
          : 'purpose_preview',
        cap: input.catalog ? 2600 : 2000,
        validate: (raw) => validatePurpose(raw, input, structured),
      },
    );
  }
  decideMany(
    entries: BulkEntry[],
    live: () => Promise<void>,
    owner?: CostOwner,
    options?: { compact?: boolean | 'grounded'; coordinator?: OpenAiQuotaCoordinator; references?: boolean },
  ) {
    assertBulkEntries(entries);
    const shared = entries[0].input;
    const compact = options?.compact ?? false;
    const ids = entries.map((entry) => entry.id);
    const references = options?.references ?? false;
    return this.structured(bulkInput(entries, references), live, owner, {
      instructions: bulkInstructions(shared, compact, references),
      schema: compact === 'grounded'
        ? groundedBulkSchema(shared, ids, references)
        : compact ? compactBulkSchema(shared, ids) : bulkSchema(shared, ids, references),
      name: compact === 'grounded' ? 'transaction_bulk_grounded'
        : compact ? 'transaction_bulk_compact' : 'transaction_bulk_preview',
      operation: options?.coordinator
        ? `purpose_category_bulk_diagnostic_${compact === 'grounded' ? 'grounded' : compact ? 'compact' : 'baseline'}`
        : compact === 'grounded' ? 'purpose_category_bulk_onboarding_grounded' : 'purpose_category_bulk_preview',
      coordinator: options?.coordinator,
      cap: 8192,
      validate: (raw) => validateMany(raw, entries, compact, references),
    });
  }
  activityMap(
    sources: PreviewSource[],
    missingProfile: string[],
    live: () => Promise<void>,
    owner?: CostOwner,
  ): Promise<ActivityMap> {
    return this.structured({ sources, missingProfile }, live, owner, {
      instructions: ACTIVITY_MAP_INSTRUCTIONS,
      schema: ACTIVITY_MAP_SCHEMA,
      name: 'business_activity_map',
      operation: 'activity_map',
      cap: 4000,
      validate: (raw) => validateActivityMap(raw, sources),
    });
  }
  private async structured<T>(
    input: unknown,
    live: () => Promise<void>,
    owner: CostOwner | undefined,
    settings: {
      instructions: string;
      schema: unknown;
      name: string;
      operation: string;
      cap: number;
      coordinator?: OpenAiQuotaCoordinator;
      validate: (raw: unknown) => T;
    },
  ): Promise<T> {
    const diagnostic = classificationDiagnostic(owner?.owner, owner?.business);
    diagnostic?.('model.input', () => ({
      operation: settings.operation, input, instructions: settings.instructions,
      schema: settings.schema,
    }));
    const serializedInput = JSON.stringify(input);
    if (serializedInput.length > MAX_PREVIEW_INPUT_CHARS)
      throw Error('PREVIEW_INPUT_TOO_LARGE');
    const trace = classificationTelemetry();
    trace?.stage('model.prepare', { operation: settings.operation });
    const model = getAgentModelId();
    const request = async (report?: (data: any) => Promise<void>) => {
      trace?.stage('model.preflight');
      await live();
      trace?.stage('quota.start');
      if (!process.env.OPENAI_API_KEY) throw Error('MODEL_NOT_CONFIGURED');
      const response = await createQuotaFetch('interactive', {
        beforeSend: live,
        ...(trace && { onStage: (phase: 'quota.admitted' | 'provider.send') => trace.stage(phase) }),
        ...(settings.coordinator && { coordinator: settings.coordinator }),
      })('https://api.openai.com/v1/responses', {
        method: 'POST',
        signal: AbortSignal.timeout(60000),
        headers: {
          Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          store: false,
          max_output_tokens: Math.min(
            settings.cap,
            positive('AGENT_MAX_OUTPUT_TOKENS'),
          ),
          reasoning: { effort: 'low' },
          input: [
            { role: 'system', content: settings.instructions },
            { role: 'user', content: serializedInput },
          ],
          text: {
            format: {
              type: 'json_schema',
              name: settings.name,
              strict: true,
              schema: settings.schema,
            },
          },
        }),
      });
      trace?.stage('provider.http', { status: response.status, ok: response.ok });
      diagnostic?.('provider.http', () => ({
        operation: settings.operation, model, status: response.status,
        requestId: response.headers.get('x-request-id'),
      }));
      if (!response.ok) {
        // Only inspect the discarded error response. Never await or log its free text.
        if (diagnostic) {
          void Promise.resolve().then(() => response.text()).then(body => {
            diagnostic('provider.error_body', () => ({ operation: settings.operation, body }));
          }).catch(error => {
            diagnostic('provider.error_body_failed', () => classificationDiagnosticError(error));
          });
        } else if (trace) void logProviderFailure(response, trace);
        throw Object.assign(Error('PREVIEW_MODEL_UNAVAILABLE'), {
          providerHttpStatus: response.status,
        });
      }
      const body = (await timed('provider.body', () => response.json())) as any;
      diagnostic?.('provider.response', () => ({ operation: settings.operation, model, body }));
      trace?.providerResponse(settings.operation);
      if (trace && Number.isSafeInteger(body.usage?.input_tokens))
        trace.count('model_input_tokens', body.usage.input_tokens);
      if (trace && Number.isSafeInteger(body.usage?.output_tokens))
        trace.count('model_output_tokens', body.usage.output_tokens);
      trace?.stage('cost.report');
      if (report)
        await report({
          units: openAiUnits(body.usage, false, model),
          requestId: body.id,
        });
      trace?.stage('model.recheck');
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
            m.content.some((c: any) => c.type === 'refusal'),
        )
      ) {
        const incompleteReason = body.incomplete_details?.reason;
        const refused = messages.some((m: any) =>
          m.content?.some((c: any) => c.type === 'refusal'),
        );
        throw Object.assign(Error('PREVIEW_MODEL_INCOMPLETE'), {
          providerOutcome: refused ? 'refusal'
            : incompleteReason === 'max_output_tokens' || incompleteReason === 'content_filter'
            ? incompleteReason : 'incomplete',
        });
      }
      const text = messages
        .flatMap((m: any) => m.content)
        .filter((c: any) => c.type === 'output_text')
        .map((c: any) => c.text || '')
        .join('');
      trace?.stage('model.parse');
      const raw = JSON.parse(text);
      try {
        trace?.stage('model.validate');
        const validated = settings.validate(raw);
        diagnostic?.('model.validated', () => ({ operation: settings.operation, validated }));
        return validated;
      } catch (error) {
        // Only guarded local diagnostics inspect this; HTTP service masks provider errors.
        if (error instanceof Error)
          Object.assign(error, { previewOutput: raw });
        throw error;
      }
    };
    trace?.stage('cost.begin', { enabled: !!(this.costs && owner) });
    try {
      return await (this.costs && owner
        ? this.costs.measure(
            owner,
            {
              feature: 'classification_preview',
              service: 'language_model',
              operation: settings.operation,
              provider: 'openai',
              model,
            },
            (report) => request(report),
          )
        : request());
    } catch (error) {
      diagnostic?.('model.failed', () => ({
        operation: settings.operation, ...classificationDiagnosticError(error),
      }));
      throw error;
    }
  }
}

const providerCodes = new Set([
  'rate_limit_exceeded', 'rate_limit_error', 'insufficient_quota', 'credit_balance_exhausted',
  'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded',
  'slow_down', 'invalid_api_key', 'invalid_request_error', 'invalid_json_schema',
  'model_not_found', 'context_length_exceeded', 'server_error', 'billing_hard_limit_reached',
]);
async function logProviderFailure(response: Response, trace: ReturnType<typeof classificationTelemetry>) {
  try {
    const body = await response.json();
    const code = [body?.error?.code, body?.error?.type].find(value => providerCodes.has(value));
    trace?.stage('provider.error', { status: response.status, code: code ?? 'unknown' });
  } catch { /* status already recorded; unreadable responses do not affect the original failure */ }
}
