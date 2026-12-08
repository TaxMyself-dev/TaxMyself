import type { LanguageModelV4 } from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";
import type { Telemetry } from "ai";

import { appRuntime } from "@/server/runtime/app-runtime.server";

import type { JourneyTiming } from "../../../../backend/shared/observability/journey-timing";
import { recordJourneyTiming } from "../../../../backend/shared/observability/journey-timing";

/** Request-correlated numeric timings only; never prompts, profiles or user identifiers. */
export const profileTurnTiming = (
  requestId: string,
  startedAt: number,
  record: (event: JourneyTiming) => void = (event) => {
    appRuntime.runFork(recordJourneyTiming(event));
  }
) => {
  const emit = (
    phase: string,
    details: Record<string, number | string> = {}
  ) => {
    record({
      journey: "chat-server-answer",
      ms: Math.round(performance.now() - startedAt),
      details: { requestId, phase, ...details },
    });
  };
  let attempts = 0;
  const wrap = (model: LanguageModelV4) =>
    wrapLanguageModel({
      model,
      middleware: {
        specificationVersion: "v4",
        wrapStream: async ({ doStream }) => {
          const attempt = ++attempts,
            began = performance.now();
          emit("provider_start", { attempt });
          try {
            const result = await doStream();
            emit("provider_ready", {
              attempt,
              waitMs: Math.round(performance.now() - began),
            });
            return result;
          } catch (error) {
            emit("provider_error", {
              attempt,
              waitMs: Math.round(performance.now() - began),
            });
            throw error;
          }
        },
      },
    });
  const telemetry: Telemetry = {
    onLanguageModelCallEnd: (event) =>
      emit("model_end", {
        durationMs: event.performance.responseTimeMs,
        inputTokens: event.usage.inputTokens ?? 0,
        uncachedTokens: event.usage.inputTokenDetails.noCacheTokens ?? 0,
        cachedTokens: event.usage.inputTokenDetails.cacheReadTokens ?? 0,
        outputTokens: event.usage.outputTokenDetails.textTokens ?? 0,
      }),
    onToolExecutionEnd: (event) =>
      emit("tool_end", {
        tool: event.toolCall.toolName,
        durationMs: event.toolExecutionMs,
        outcome: event.toolOutput.type === "tool-error" ? "error" : "success",
      }),
  };
  return { emit, wrap, telemetry };
};
