import { randomUUID } from "node:crypto";

import type { LanguageModelV4, LanguageModelV4Usage } from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";

import { currentAgentDomain } from "@/server/runtime/agent-request-context";

import { getAgentModelId } from "../../../../../src/agent-harness/agent-model.config";
import type { AiCostCall } from "../../../../../src/ai-costs/ai-costs.contract";
import { openAiUnits } from "../../../../../src/ai-costs/ai-costs.units";

// KeepInTax extension: measure at the transport boundary, including SDK retries.
/**
 * Converts OpenAI inclusive token totals to disjoint billing quantities.
 * @param usage - Provider-reported token totals.
 * @param model - Exact model used for this billed generation.
 * @returns Billing quantities, or undefined when totals are unavailable.
 */
export const costUnits = (
  usage: LanguageModelV4Usage,
  model = getAgentModelId()
): Record<string, number> | undefined => {
  const { raw } = usage;

  return openAiUnits(
    raw ?? {
      input_tokens: usage.inputTokens.total,
      output_tokens: usage.outputTokens.total,
      input_tokens_details: {
        cached_tokens: usage.inputTokens.cacheRead,
        cache_write_tokens: usage.inputTokens.cacheWrite,
      },
    },
    false,
    model
  );
};

/**
 * Records each transport attempt through the verified request's cost port.
 * @param model - The original provider model.
 * @param operation - The product operation being measured.
 * @param parentId - Conversation or action correlation identifier.
 * @param record - Optional cost port for isolated callers and tests.
 * @returns A model preserving the provider interface and streaming behavior.
 */
export const costModel = (
  model: LanguageModelV4,
  operation: string,
  parentId?: string,
  record = currentAgentDomain()?.recordAiCost
): LanguageModelV4 => {
  // Standalone template/tests have no KeepInTax billing backend.
  if (!record) {
    return model;
  }

  const start = async () => {
    const event: AiCostCall = {
      id: randomUUID(),
      feature: "chat",
      service: "language_model",
      operation,
      provider: "openai",
      model: model.modelId,
      parentId,
      status: "pending",
    };

    await record(event);

    return event;
  };

  const finish = async (
    event: AiCostCall,
    usage?: LanguageModelV4Usage,
    requestId?: string,
    attempt = 0
  ): Promise<void> => {
    try {
      await record({
        ...event,
        status: usage ? "completed" : "unknown",
        units: usage ? costUnits(usage, model.modelId) : undefined,
        requestId,
      });
    } catch {
      // A failed settlement retries the same event, never a paid request.
      if (attempt < 2) {
        await finish(event, usage, requestId, attempt + 1);
      } else {
        console.error("AI_COST_SETTLEMENT_FAILED", event.id);
      }
    }
  };

  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: async ({ doGenerate }) => {
        const event = await start();

        try {
          const result = await doGenerate();
          await finish(event, result.usage, result.response?.id);

          return result;
        } catch (error) {
          await finish(event);
          throw error;
        }
      },
      wrapStream: async ({ doStream }) => {
        const event = await start();

        try {
          const result = await doStream();
          let completed = false;
          let requestId: string | undefined;

          return {
            ...result,
            stream: result.stream.pipeThrough(
              new TransformStream({
                async transform(part, controller) {
                  if (part.type === "response-metadata") {
                    requestId = part.id;
                  }

                  if (part.type === "finish") {
                    await finish(event, part.usage, requestId);
                    completed = true;
                  }

                  controller.enqueue(part);
                },
                async flush() {
                  if (!completed) {
                    await finish(event);
                  }
                },
              })
            ),
          };
        } catch (error) {
          await finish(event);
          throw error;
        }
      },
    },
  });
};
