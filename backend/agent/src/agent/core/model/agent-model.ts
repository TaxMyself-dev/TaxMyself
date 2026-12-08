import { createOpenAI } from "@ai-sdk/openai";
import type { OpenAIProvider } from "@ai-sdk/openai";
import { Config, Context, Effect, Layer, Option, Redacted } from "effect";

import { currentAgentDomain } from "@/server/runtime/agent-request-context";

import { getAgentModelId } from "../../../../../src/agent-harness/agent-model.config";
import { createQuotaFetch } from "../../../../../src/ai-quota/openai-fetch";

// The model behind chat, tools, titles and summaries is read from AGENT_MODEL.
// A model change requires environment update/restart, not a rebuild. Re-run evals before rollout.
export const agentModelId = getAgentModelId;

/**
 * The agent's model as the AI SDK calls it (the chat's agent loop, chat
 * titles, conversation summaries). OPENAI_API_KEY (.env.local, server only)
 * is read when the layer is built; without it the layer still builds and
 * each model call fails as the AI SDK fails without a key.
 */
export class AgentLanguageModel extends Context.Service<
  AgentLanguageModel,
  { readonly model: ReturnType<OpenAIProvider> }
>()("app/agent/AgentLanguageModel") {
  static readonly layer = Layer.effect(
    AgentLanguageModel,
    Effect.gen(function* makeAgentLanguageModel() {
      const key = yield* Effect.orDie(
        Config.option(Config.Redacted("OPENAI_API_KEY"))
      );

      const openai = createOpenAI({
        fetch: createQuotaFetch("interactive", {
          mediaEstimate: async (body) => {
            const estimate = currentAgentDomain()?.estimateOpenAiMedia;

            if (estimate) {
              return await estimate(body);
            }

            if (
              /"(?:input_image|input_file|image_url|file)"/u.test(
                JSON.stringify(body)
              )
            ) {
              throw new Error("AI_QUOTA_MEDIA_INSPECTION_UNAVAILABLE");
            }

            return {
              inputTokens: Buffer.byteLength(JSON.stringify(body), "utf-8"),
              images: 0,
            };
          },
        }),
        apiKey: key.pipe(Option.map(Redacted.value), Option.getOrUndefined),
      });

      return AgentLanguageModel.of({ model: openai(agentModelId()) });
    })
  );
}
