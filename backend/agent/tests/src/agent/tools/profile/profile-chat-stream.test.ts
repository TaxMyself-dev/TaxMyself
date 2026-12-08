import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { streamAgentChatTurn } from "@/agent/chat/turn/agent-chat-turn-stream.server";
import { createAppAgent } from "@/agent/core/agent/app-agent";
import type { UserProfileSnapshot } from "@/agent/core/ports/profile-memory";
import { profileContextHistory } from "@/agent/tools/profile/profile-model-context";
import type { AgentChatMessage } from "@/lib/agent-chat/conversation/agent-chat-messages";

import { unusedEvalBooks } from "../../../../evals/agent/harness/agent-eval-books";
import {
  createAgentEvalSession,
  createEvalTaskStore,
  createEvalOpportunityStore,
} from "../../../../evals/agent/harness/agent-eval-scenario";
import { emptyEvalSettings } from "../../../../evals/agent/harness/agent-eval-settings-fixtures";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const snapshot: UserProfileSnapshot = {
  businessNumber: "111",
  version: { person: 1, business: 2 },
  fields: [],
  facts: [],
  missing: [],
  story: { person: "", business: "" },
};

describe.each([false, true])(
  "ordinary profile stream (save fails: %s)",
  (saveFails) => {
    it.each([null, "111"])(
      "streams meaningful text while a profile save is pending (surface %s)",
      async (onboardingBusiness) => {
        const gate = Promise.withResolvers<null>();
        const entered = Promise.withResolvers<null>();
        const firstVisible = Promise.withResolvers<null>();
        let saved = false;
        let calls = 0;
        const inputs: unknown[] = [];
        const question = "אילו עבודות נגרות אתם עושים בדרך כלל?";

        const model = new MockLanguageModelV4({
          doStream: async () => {
            const first = calls === 0;
            calls += 1;

            return await Promise.resolve({
              stream: convertArrayToReadableStream([
                { type: "stream-start" as const, warnings: [] },
                { type: "text-start" as const, id: "text" },
                {
                  type: "text-delta" as const,
                  id: "text",
                  delta: first ? question : "השמירה נכשלה.",
                },
                { type: "text-end" as const, id: "text" },
                ...(first
                  ? [
                      {
                        type: "tool-call" as const,
                        toolCallId: "save",
                        toolName: "updateUserProfile",
                        input: JSON.stringify({
                          businessNumber: "111",
                          version: snapshot.version,
                          intent: "share",
                          facts: [
                            {
                              field: "activity",
                              scope: "business",
                              statement: "נגר עצמאי",
                              value: "נגרות",
                              state: "known",
                              change: "add",
                              precision: "unknown",
                              evidence: "נגר עצמאי",
                            },
                          ],
                        }),
                      },
                    ]
                  : []),
                {
                  type: "finish" as const,
                  finishReason: {
                    unified: first
                      ? ("tool-calls" as const)
                      : ("stop" as const),
                    raw: first ? "tool_calls" : "stop",
                  },
                  usage,
                },
              ]),
            });
          },
        });

        const request: Parameters<typeof createAppAgent>[0] = {
          conversationId: crypto.randomUUID(),
          userId: crypto.randomUUID(),
          locale: "he",
          model,
          supabase: createAgentEvalSession({}, []),
          settings: emptyEvalSettings,
          tasks: createEvalTaskStore([], []),
          opportunities: createEvalOpportunityStore([], []),
          books: unusedEvalBooks(() => Effect.die("unused")),
          webSearch: { search: () => Effect.die("unused") },
          email: { send: () => Effect.die("unused") },
          profileMessage: "אני נגר עצמאי",
          profileMemory: {
            read: async () => await Promise.resolve(snapshot),
            update: async (input) => {
              inputs.push(input);
              entered.resolve(null);
              await gate.promise;

              if (saveFails) {
                throw new Error("AGENT_PROFILE_VERSION_CONFLICT");
              }

              saved = true;

              return snapshot;
            },
          },
        };

        if (onboardingBusiness !== null) {
          request.onboardingBusiness = onboardingBusiness;
        }

        const agent = createAppAgent(request);

        const message: AgentChatMessage = {
          id: crypto.randomUUID(),
          role: "user",
          parts: [{ type: "text", text: "אני נגר עצמאי" }],
        };

        const abort = new AbortController();
        const chunks: { type: string }[] = [];

        try {
          const stream = await streamAgentChatTurn({
            agent,
            history: [message],
            originalMessages: [message],
            abortSignal: abort.signal,
            startMetadata: { createdAt: "2026-12-02T00:00:00.000Z" },
            finishMetadata: () => ({ createdAt: "2026-12-02T00:00:00.000Z" }),
            stopHooks: async () => await Promise.resolve(null),
            onStepEnd: () => {},
            onEnd: () => {},
            onError: () => "error",
          });

          const drain = (async () => {
            for await (const chunk of stream) {
              chunks.push(chunk);

              if (chunk.type === "text-delta") {
                firstVisible.resolve(null);
              }
            }
          })();

          await firstVisible.promise;
          expect({
            saved,
            questionVisible: JSON.stringify(chunks).includes(question),
          }).toStrictEqual({ saved: false, questionVisible: true });
          expect(JSON.stringify(chunks)).not.toContain("הפרט נשמר");
          await entered.promise;
          expect(saved).toBeFalsy();
          gate.resolve(null);
          await drain;
          expect({
            saved,
            inputCount: inputs.length,
            calls,
            questionVisible: JSON.stringify(chunks).includes(question),
          }).toStrictEqual({
            saved: !saveFails,
            inputCount: 1,
            calls: saveFails ? 2 : 1,
            questionVisible: true,
          });
        } finally {
          gate.resolve(null);
          abort.abort();
        }
      }
    );
  }
);

describe("old onboarding wire-format compatibility", () => {
  it("retains the transcript without teaching the model retired reply/source-ID calls", () => {
    const legacyReply = {
      reply: "OLD_WIRE_REPLY",
      onboardingReply: "OLD_WIRE_REPLY",
    };

    const stored: AgentChatMessage[] = [
      {
        id: "u",
        role: "user",
        parts: [{ type: "text", text: "אני נגר עצמאי" }],
      },
      {
        id: "a",
        role: "assistant",
        parts: [
          {
            type: "tool-updateUserProfile",
            toolCallId: "legacy",
            state: "output-available",
            input: {
              businessNumber: "111",
              version: snapshot.version,
              intent: "share",
              facts: [
                {
                  field: "activity",
                  scope: "business",
                  statement: "נגר עצמאי",
                  value: "נגרות",
                  state: "known",
                  change: "add",
                  precision: "unknown",
                  evidence: ["source-0"],
                },
              ],
              ...legacyReply,
            },
            output: {
              businessNumber: "111",
              version: snapshot.version,
              profileOperation: "share",
              changedFields: ["activity"],
              changedFactCount: 1,
              ...legacyReply,
            },
          },
          { type: "text", text: "באיזה מקום אתם עובדים?" },
        ],
      },
    ];

    const original = structuredClone(stored);
    const model = profileContextHistory(stored);
    expect(stored).toStrictEqual(original);
    expect(JSON.stringify(model)).toContain("באיזה מקום אתם עובדים?");
    expect(JSON.stringify(model)).not.toMatch(/OLD_WIRE_REPLY|source-0/u);
  });
});
