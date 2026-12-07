import {
  ActivityMap,
  ACTIVITY_MAP_INSTRUCTIONS,
  ACTIVITY_MAP_SCHEMA,
  validateActivityMap,
} from './activity-map.domain';
import { PreviewSource } from './preview.domain';
import { Injectable, Optional } from '@nestjs/common';
import { createQuotaFetch } from '../ai-quota/openai-fetch';
import { positive } from '../ai-quota/ai-config';
import { getAgentModelId } from '../agent-harness/agent-model.config';
import { AiCostsService, CostOwner } from '../ai-costs/ai-costs.service';
import { openAiUnits } from '../ai-costs/ai-costs.units';
import {
  PurposeInput,
  PREVIEW_INSTRUCTIONS,
  MAP_PURPOSE_INSTRUCTIONS,
  PURPOSE_SCHEMA,
  validatePurpose,
} from './preview.domain';
@Injectable()
export class PurposePreviewModel {
  constructor(@Optional() private readonly costs?: AiCostsService) {}
  decide(input: PurposeInput, live: () => Promise<void>, owner?: CostOwner) {
    return this.structured(input, live, owner, {
      instructions:
        PREVIEW_INSTRUCTIONS +
        (input.activityMap ? '\n' + MAP_PURPOSE_INSTRUCTIONS : ''),
      schema: PURPOSE_SCHEMA,
      name: 'transaction_purpose_preview',
      operation: 'purpose_preview',
      cap: 2000,
      validate: (raw) => validatePurpose(raw, input),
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
      validate: (raw: unknown) => T;
    },
  ): Promise<T> {
    if (JSON.stringify(input).length > 18000)
      throw Error('PREVIEW_INPUT_TOO_LARGE');
    const model = getAgentModelId();
    const request = async (report?: (data: any) => Promise<void>) => {
      await live();
      if (!process.env.OPENAI_API_KEY) throw Error('MODEL_NOT_CONFIGURED');
      const response = await createQuotaFetch('interactive', {
        beforeSend: live,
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
            { role: 'user', content: JSON.stringify(input) },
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
      if (!response.ok) throw Error('PREVIEW_MODEL_UNAVAILABLE');
      const body = (await response.json()) as any;
      if (report)
        await report({
          units: openAiUnits(body.usage, false, model),
          requestId: body.id,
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
            m.content.some((c: any) => c.type === 'refusal'),
        )
      )
        throw Error('PREVIEW_MODEL_INCOMPLETE');
      const text = messages
        .flatMap((m: any) => m.content)
        .filter((c: any) => c.type === 'output_text')
        .map((c: any) => c.text || '')
        .join('');
      return settings.validate(JSON.parse(text));
    };
    return this.costs && owner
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
      : request();
  }
}
