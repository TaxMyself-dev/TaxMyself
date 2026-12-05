import { Injectable, Optional } from '@nestjs/common';
import { createQuotaFetch } from '../ai-quota/openai-fetch';
import { positive } from '../ai-quota/ai-config';
import { getAgentModelId } from '../agent-harness/agent-model.config';
import { AiCostsService, CostOwner } from '../ai-costs/ai-costs.service';
import { openAiUnits } from '../ai-costs/ai-costs.units';
import {
  PurposeInput,
  PREVIEW_INSTRUCTIONS,
  PURPOSE_SCHEMA,
  validatePurpose,
} from './preview.domain';
@Injectable()
export class PurposePreviewModel {
  constructor(@Optional() private readonly costs?: AiCostsService) {}
  async decide(
    input: PurposeInput,
    live: () => Promise<void>,
    owner?: CostOwner,
  ) {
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
            2000,
            positive('AGENT_MAX_OUTPUT_TOKENS'),
          ),
          reasoning: { effort: 'low' },
          input: [
            { role: 'system', content: PREVIEW_INSTRUCTIONS },
            { role: 'user', content: JSON.stringify(input) },
          ],
          text: {
            format: {
              type: 'json_schema',
              name: 'transaction_purpose_preview',
              strict: true,
              schema: PURPOSE_SCHEMA,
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
      return validatePurpose(JSON.parse(text), input);
    };
    return this.costs && owner
      ? this.costs.measure(
          owner,
          {
            feature: 'classification_preview',
            service: 'language_model',
            operation: 'purpose_preview',
            provider: 'openai',
            model,
          },
          (report) => request(report),
        )
      : request();
  }
}
