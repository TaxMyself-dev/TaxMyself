import { describe, it, expect, vi } from "vitest";

import type { AgentSqlDatabase } from "../../../../backend/shared/mysql/mysql-agent-database";
import { agentDatabaseFunction } from "../../../../backend/shared/mysql/mysql-agent-functions";
const chat = "00000000-0000-4000-8000-000000000001";
const message = "00000000-0000-4000-8000-000000000002";
const stream = "00000000-0000-4000-8000-000000000003";
const args = {
  chat_id: chat,
  answer_stream_id: stream,
  chat_name: null,
  chat_pinned: false,
  lease_seconds: 300,
  include_preparation: true,
  message_id: message,
};
const run = async ({
  busy = false,
  foreign = false,
  full = false,
  role = "user",
} = {}) => {
  const query = vi.fn(async (sql: string, _params?: readonly unknown[]) => {
    if (sql.startsWith("UPDATE agent_chat_conversations"))
      return { rows: [], affectedRows: busy || foreign ? 0 : 1 };
    if (sql.startsWith("SELECT answering_until"))
      return {
        rows: foreign ? [] : [{ answering_until: "2026-11-30 12:00:00" }],
        affectedRows: 0,
      };
    if (sql.startsWith("SELECT id,role,parts"))
      return {
        rows: Array.from({ length: full ? 1000 : 1 }, () => ({
          id: message,
          role: "user",
          parts: [{ type: "text", text: "שלום" }],
          created_at: "2026-11-30 11:00:00",
          finished_at: null,
        })),
        affectedRows: 0,
      };
    if (sql.startsWith("SELECT * FROM user_settings"))
      return {
        rows: [
          {
            user_id: "owner",
            profile_kind: "individual",
            languages: ["he"],
            agent_action_rules: {},
          },
        ],
        affectedRows: 0,
      };
    if (sql.startsWith("SELECT id,content"))
      return {
        rows: [
          {
            id: "memory",
            content: "העדפה",
            created_at: "2026-11-30 11:00:00",
            updated_at: "2026-11-30 11:00:00",
          },
        ],
        affectedRows: 0,
      };
    return { rows: [], affectedRows: 0 };
  });
  const database: AgentSqlDatabase = {
    query: async () => {
      throw Error("must use claim connection");
    },
    transaction: async (work) => work({ query }),
  };
  const fn = agentDatabaseFunction("claim_agent_chat_answer");
  if (!fn) throw Error("missing claim");
  const result = await fn(
    {
      database,
      scope:
        role === "user"
          ? { role: "user", userId: "owner", businessNumber: "111" }
          : { role: "service" },
    },
    args
  );
  return { result, query };
};
describe("claim preparation snapshot", () => {
  it("uses the existing claim connection and scopes every preparation read", async () => {
    const { result, query } = await run();
    expect(result).toMatchObject([
      {
        status: "claimed",
        preparation: {
          messageStored: false,
          settings: { user_id: "owner", languages: ["he"] },
          history: [{ id: message, parts: [{ type: "text", text: "שלום" }] }],
        },
      },
    ]);
    const reads = query.mock.calls.filter(
      ([sql]) =>
        sql.startsWith("SELECT") && !sql.startsWith("SELECT answering_until")
    );
    expect(reads).toHaveLength(4);
    for (const [sql, params] of reads) {
      expect(sql).toContain("user_id=?");
      expect(params).toContain("owner");
    }
    expect(reads[0][1]).toEqual([chat, "owner"]);
    expect(reads[1][1]).toEqual([message, "owner"]);
  });
  it.each([{ busy: true }, { foreign: true }])(
    "returns no private preparation when claim fails: %j",
    async (options) => {
      const { result, query } = await run(options);
      expect(result).not.toMatchObject([{ preparation: expect.anything() }]);
      expect(
        query.mock.calls.some(
          ([sql]) =>
            sql.includes("FROM user_settings") ||
            sql.includes("FROM agent_memories")
        )
      ).toBe(false);
    }
  );
  it("keeps the paginated reader for a full history page", async () => {
    const { result } = await run({ full: true });
    expect(result).toMatchObject([{ status: "claimed" }]);
    expect((result as Record<string, unknown>[])[0]).not.toHaveProperty(
      "preparation"
    );
  });
  it("rejects service scope before private reads", async () => {
    await expect(run({ role: "service" })).rejects.toThrow();
  });
});
