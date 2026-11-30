import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";

import { streamAgentChatTurn } from "@/agent/chat/turn/agent-chat-turn-stream.server";
import { createAppAgent } from "@/agent/core/agent/app-agent";
import { createAgentStopHooks } from "@/agent/core/turn/agent-stop-hooks";
import { onboardingSavedReply } from "@/agent/tools/profile/onboarding-saved-reply";

import { unusedEvalBooks } from "../../../../evals/agent/harness/agent-eval-books";
import {
  createAgentEvalSession,
  createEvalOpportunityStore,
  createEvalTaskStore,
} from "../../../../evals/agent/harness/agent-eval-scenario";
import { emptyEvalSettings } from "../../../../evals/agent/harness/agent-eval-settings-fixtures";

const reply = "הבנתי, העסק פעיל. מאיפה אתם עובדים?";
const snapshot = {
  businessNumber: "111",
  version: { person: 0, business: 1 },
  story: { person: "", business: "" },
  fields: [],
  facts: [],
  missing: [],
};
const input = {
  businessNumber: "111",
  version: { person: 0, business: 0 },
  intent: "share",
  facts: [
    {
      field: "business_stage",
      scope: "business",
      statement: "העסק פעיל",
      value: "פעיל",
      state: "known",
      change: "add",
      precision: "unknown",
      evidence: ["source-0"],
    },
  ],
  reply,
};
const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const die = () => Effect.die(new Error("unused"));
const run = async (
  update: () => Promise<typeof snapshot>,
  payload: Omit<typeof input, "reply"> & { reply?: string } = input,
  ordinary = false
) => {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      calls += 1;
      return {
        stream: convertArrayToReadableStream<LanguageModelV4StreamPart>(
          calls === 1
            ? [
                { type: "stream-start", warnings: [] },
                {
                  type: "tool-call",
                  toolCallId: "save",
                  toolName: "updateUserProfile",
                  input: JSON.stringify(payload),
                },
                {
                  type: "finish",
                  finishReason: { unified: "tool-calls", raw: "tool_calls" },
                  usage,
                },
              ]
            : [
                { type: "stream-start", warnings: [] },
                { type: "text-start", id: "fallback" },
                {
                  type: "text-delta",
                  id: "fallback",
                  delta: "נדרשת בדיקה נוספת.",
                },
                { type: "text-end", id: "fallback" },
                {
                  type: "finish",
                  finishReason: { unified: "stop", raw: "stop" },
                  usage,
                },
              ]
        ),
      };
    },
  });
  const agent = createAppAgent({
    onboardingBusiness: ordinary ? undefined : "111",
    profileMessage: "העסק פעיל",
    profileMemory: { read: async () => snapshot, update },
    conversationId: "6f1c2a1e-4444-4a1a-8a1a-444444444444",
    userId: "6f1c2a1e-6666-4a1a-8a1a-666666666666",
    model,
    supabase: createAgentEvalSession({}, []),
    settings: emptyEvalSettings,
    tasks: createEvalTaskStore([], []),
    opportunities: createEvalOpportunityStore([], []),
    webSearch: { search: die },
    email: { send: die },
    books: unusedEvalBooks(die),
    locale: "he",
  });
  let saved: unknown;
  const check = vi.fn(async () => []);
  const stream = await streamAgentChatTurn({
    onboardingBusiness: ordinary ? undefined : "111",
    agent,
    history: [
      {
        id: "user",
        role: "user",
        parts: [{ type: "text", text: "העסק פעיל" }],
      },
    ],
    originalMessages: [],
    abortSignal: new AbortController().signal,
    startMetadata: undefined,
    finishMetadata: () => ({ createdAt: "2026-11-30T12:00:00.000Z" }),
    stopHooks: createAgentStopHooks(check),
    onStepEnd: () => {},
    onEnd: (message) => {
      saved = message;
    },
    onError: () => "failure",
  });
  const chunks: { type: string; delta?: string }[] = [];
  const consuming = (async () => {
    for await (const chunk of stream) chunks.push(chunk);
  })();
  return { consuming, chunks, calls: () => calls, saved: () => saved, check };
};

describe("saved onboarding response", () => {
  it("waits for commit, makes one model call, persists reply and retains stop checks", async () => {
    let commit!: (value: typeof snapshot) => void;
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pending = new Promise<typeof snapshot>((resolve) => {
      commit = resolve;
    });
    const result = await run(async () => {
      started();
      return pending;
    });
    await startedPromise;
    expect(
      JSON.stringify(
        result.chunks.filter((chunk) => chunk.type === "text-delta")
      )
    ).not.toContain(reply);
    commit(snapshot);
    await result.consuming;
    expect(result.calls()).toBe(1);
    expect(JSON.stringify(result.chunks)).toContain(reply);
    expect(JSON.stringify(result.saved())).toContain(reply);
    expect(result.check).toHaveBeenCalledOnce();
  });
  it("discards the proposed success reply when the commit fails and continues dynamically", async () => {
    const result = await run(async () => {
      throw new Error("PROFILE_VERSION_CONFLICT");
    });
    await result.consuming;
    expect(result.calls()).toBe(2);
    const text = result.chunks
      .filter((c) => c.type === "text-delta")
      .map((c) => c.delta ?? "")
      .join("");
    expect(text).not.toContain(reply);
    expect(text).toContain("נדרשת בדיקה נוספת");
  });
  it("keeps transitions on the dynamic path even when a reply was proposed", async () => {
    const result = await run(async () => snapshot, {
      ...input,
      facts: [{ ...input.facts[0]!, change: "transition" }],
    });
    await result.consuming;
    expect(result.calls()).toBe(2);
  });
  it("keeps ordinary chat on its existing model loop", async () => {
    const result = await run(async () => snapshot, input, true);
    await result.consuming;
    expect(result.calls()).toBe(2);
    expect(
      result.chunks
        .filter((c) => c.type === "text-delta")
        .map((c) => c.delta)
        .join("")
    ).not.toContain(reply);
  });
  it("continues dynamically when no reply was supplied", async () => {
    const payload = { ...input, reply: undefined };
    const result = await run(async () => snapshot, payload);
    await result.consuming;
    expect(result.calls()).toBe(2);
  });
  it("never uses a proposed reply for deletion", async () => {
    const result = await run(async () => snapshot, {
      ...input,
      intent: "forget_all",
      facts: [],
    });
    await result.consuming;
    expect(result.calls()).toBe(2);
  });
  it("does not end on an unmatched result or alongside another tool", () => {
    expect(
      onboardingSavedReply({
        toolCalls: [{ toolName: "updateUserProfile", toolCallId: "a" }],
        toolResults: [
          {
            toolName: "updateUserProfile",
            toolCallId: "b",
            output: {
              onboardingReply: reply,
              profileOperation: "share",
              version: {},
            },
          },
        ],
      })
    ).toBeUndefined();
    expect(
      onboardingSavedReply({
        toolCalls: [
          { toolName: "updateUserProfile", toolCallId: "a" },
          { toolName: "readUserProfile", toolCallId: "b" },
        ],
        toolResults: [],
      })
    ).toBeUndefined();
  });
});
