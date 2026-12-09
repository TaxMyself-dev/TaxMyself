import {
  Config,
  Context,
  Effect,
  Layer,
  Option,
  Schema,
  Redacted,
} from "effect";
import type { Duration } from "effect";
import { FetchHttpClient } from "effect/http";

import { createQuotaFetch } from "../../../../src/ai-quota/openai-fetch";
import type { OpenAiQuotaCoordinator } from "../../../../src/ai-quota/openai-quota";
import { OpenAiResponseError } from "./openai-response-error";

// The one place that POSTs to the OpenAI Responses API (POST /v1/responses),
// for the gpt-6-luna callers, such as the monitor's match descriptions
// (backend/monitor/scoring/task-match-description.ts). Each caller builds its request
// body, picks its timeout, and maps OpenAiResponseError to its own message.
// OPENAI_API_KEY is read when the layer is built; without it the layer still
// builds and every request fails with `missing_key`, before any request.

// The parts of an OpenAI Responses API reply that the callers read: its
// status and the message content.
const openAiResponseSchema = Schema.Struct({
  status: Schema.String,
  output: Schema.Array(
    Schema.Struct({
      type: Schema.String,
      content: Schema.optional(
        Schema.Array(
          Schema.Struct({
            type: Schema.String,
            text: Schema.optional(Schema.String),
          })
        )
      ),
    })
  ),
});

type OpenAiResponse = typeof openAiResponseSchema.Type;

/**
 * Every content item of the reply's messages, refusals included.
 *
 * @param response - The reply.
 * @returns The content items, in order.
 */
export const readOpenAiMessageContent = (response: OpenAiResponse) =>
  response.output.flatMap((item) =>
    item.type === "message" ? (item.content ?? []) : []
  );

/**
 * The reply's output text, joined across its messages.
 *
 * @param response - The reply.
 * @returns The text, or an empty string when the reply has none.
 */
export const readOpenAiOutputText = (response: OpenAiResponse) =>
  readOpenAiMessageContent(response)
    .flatMap((item) => (item.type === "output_text" ? [item.text ?? ""] : []))
    .join("");

// The request body the callers build (POST /v1/responses): a gpt-6-luna
// request for one structured JSON answer.
interface OpenAiResponseRequest {
  model: string;
  store: boolean;
  reasoning: { effort: "none" | "low" };
  max_output_tokens: number;
  instructions: string;
  input: string;
  text: {
    format: {
      type: "json_schema";
      name: string;
      strict: boolean;
      schema: unknown;
    };
  };
}

const openAiResponseUnavailable = () =>
  new OpenAiResponseError({ failure: "unavailable" });

const decodeOpenAiResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(openAiResponseSchema)
);

/**
 * OpenAI's Responses API: creates one response from the caller's request body.
 */
export class OpenAiResponses extends Context.Service<
  OpenAiResponses,
  {
    // Creates one response from the caller's request body. The timeout
    // covers the request and reading its body.
    readonly create: (
      body: OpenAiResponseRequest,
      options: { readonly timeout: Duration.Input }
    ) => Effect.Effect<OpenAiResponse, OpenAiResponseError>;
  }
>()("app/shared/OpenAiResponses") {
  /**
   * Builds the Responses client with an explicit quota port for isolated callers.
   * @param coordinator - Shared production coordinator or faithful isolated test coordinator.
   * @returns The Responses service layer, preserving transport and cancellation.
   */
  static layerWithQuota(coordinator?: OpenAiQuotaCoordinator) {
    return Layer.effect(
      OpenAiResponses,
      Effect.gen(function* makeOpenAiResponses() {
        const key = yield* Effect.orDie(
          Config.option(Config.Redacted("OPENAI_API_KEY"))
        );

        const transport = yield* FetchHttpClient.Fetch;

        const quotaFetch = createQuotaFetch("background", {
          fetch: transport,
          coordinator,
        });

        // No trace headers: the request carries only what OpenAI asks for.

        const postOpenAiResponse = Effect.fnUntraced(
          function* postOpenAiResponse(
            apiKey: Redacted.Redacted,
            body: OpenAiResponseRequest
          ) {
            const response = yield* Effect.tryPromise({
              try: async (signal) =>
                await quotaFetch("https://api.openai.com/v1/responses", {
                  method: "POST",
                  signal,
                  headers: {
                    Authorization: `Bearer ${Redacted.value(apiKey)}`,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify(body),
                }),
              catch: openAiResponseUnavailable,
            });

            if (!response.ok) {
              return yield* new OpenAiResponseError({ failure: "rejected" });
            }

            return yield* Effect.tryPromise({
              try: async () => await response.text(),
              catch: openAiResponseUnavailable,
            });
          }
        );

        const create = Effect.fn("OpenAiResponses.create")(function* create(
          body: OpenAiResponseRequest,
          options: { readonly timeout: Duration.Input }
        ) {
          if (Option.isNone(key)) {
            return yield* new OpenAiResponseError({ failure: "missing_key" });
          }

          const text = yield* postOpenAiResponse(key.value, body).pipe(
            Effect.timeoutOrElse({
              duration: options.timeout,
              orElse: () => Effect.fail(openAiResponseUnavailable()),
            })
          );

          const parsed = decodeOpenAiResponse(text);

          if (Option.isNone(parsed)) {
            return yield* new OpenAiResponseError({ failure: "malformed" });
          }

          return parsed.value;
        });

        return OpenAiResponses.of({ create });
      })
    );
  }

  static readonly layerNoDeps = this.layerWithQuota();

  static readonly layer = this.layerNoDeps.pipe(
    Layer.provide(FetchHttpClient.layer)
  );
}
