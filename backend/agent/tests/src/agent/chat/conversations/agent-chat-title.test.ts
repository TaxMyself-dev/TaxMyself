import { Effect, Context } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  messages: vi.fn(),
  usage: vi.fn(),
}));
vi.mock("ai", () => ({ generateText: mocks.generate }));
vi.mock("@/agent/chat/messages/agent-chat-message-storage.server", () => ({
  readStoredAgentChatMessages: () => Effect.succeed(mocks.messages()),
}));
vi.mock("@/agent/core/model/agent-model", () => ({
  AgentLanguageModel: class extends Context.Service<any, any>()(
    "test/Model"
  ) {},
}));
vi.mock("@/agent/core/model/agent-cost-model", () => ({
  costModel: (model: any) => model,
}));
vi.mock("@/agent/core/model/agent-usage.server", () => ({
  recordAgentUsage: (...args: any[]) => {
    mocks.usage(...args);
    return Effect.void;
  },
}));
vi.mock("@/server/integrations/langfuse-tracing.server", () => ({
  langfuseCallTelemetry: () => Effect.succeed(undefined),
}));
import { nameStoredAgentChatConversation } from "../../../../../src/agent/chat/conversations/agent-chat-title.server";
import { AgentLanguageModel } from "../../../../../src/agent/core/model/agent-model";
function database(name: string | null = null) {
  const row = { name },
    db: any = {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }),
        }),
        update: (change: any) => ({
          eq: () => ({
            is: () => ({
              select: async () => {
                if (row.name !== null) return { data: [], error: null };
                row.name = change.name;
                return { data: [row], error: null };
              },
            }),
          }),
        }),
      }),
    };
  return { row, db };
}
function run(db: any, id = "chat") {
  return Effect.runPromise(
    nameStoredAgentChatConversation(db, "owner", id).pipe(
      Effect.provideService(AgentLanguageModel, { model: {} as any })
    )
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.messages.mockReturnValue([
    {
      id: "u",
      role: "user",
      parts: [{ type: "text", text: "כמה הוצאתי על דלק השנה?" }],
    },
    {
      id: "a",
      role: "assistant",
      parts: [{ type: "text", text: "ההוצאות הן 500" }],
    },
  ]);
  mocks.generate.mockResolvedValue({
    text: "הוצאות דלק שנתיות",
    usage: { inputTokens: 10, outputTokens: 5 },
  });
});
describe("one automatic chat title", () => {
  it("skips existing manual/automatic names before any model or message read", async () => {
    const { db } = database("שם ידני");
    expect(await run(db)).toBeNull();
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.messages).not.toHaveBeenCalled();
  });
  it("names once, records usage and does not call AI again", async () => {
    const { db, row } = database();
    expect(await run(db)).toBe("הוצאות דלק שנתיות");
    await run(db);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.usage).toHaveBeenCalledTimes(1);
    expect(row.name).toBe("הוצאות דלק שנתיות");
    expect(mocks.generate.mock.calls[0][0].maxOutputTokens).toBe(96);
  });
  it("skips greetings without paid calls and can name a later substantive turn", async () => {
    const { db } = database();
    mocks.messages.mockReturnValueOnce([
      { role: "user", parts: [{ type: "text", text: "היי!" }] },
    ]);
    expect(await run(db)).toBeNull();
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(await run(db)).toBe("הוצאות דלק שנתיות");
  });
  it("deduplicates concurrent requests while protecting a manual rename during generation", async () => {
    const { db, row } = database();
    let finish!: (v: any) => void;
    mocks.generate.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    );
    const first = run(db);
    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(1));
    expect(await run(db)).toBeNull();
    row.name = "בחרתי ידנית";
    finish({ text: "AI title", usage: {} });
    expect(await first).toBeNull();
    expect(row.name).toBe("בחרתי ידנית");
  });
  it("persists a readable fallback on model failure without a paid retry", async () => {
    const { db, row } = database();
    mocks.generate.mockRejectedValueOnce(Error("offline"));
    await run(db);
    expect(row.name).toContain("דלק");
    await run(db);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
  });
  it("does not recreate a deleted conversation", async () => {
    const db: any = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    };
    expect(await run(db)).toBeNull();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
});
