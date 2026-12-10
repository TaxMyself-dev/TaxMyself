import { describe, expect, it } from "vitest";

import { resolveAgentUserId } from "../../../../backend/shared/mysql/mysql-agent-clients";
import type {
  AgentSqlDatabase,
  AgentSqlExecutor,
  AgentSqlParameter,
  AgentSqlResult,
} from "../../../../backend/shared/mysql/mysql-agent-database";

function fixture() {
  const users = new Map<string, string>();
  const settings = new Map<string, { writingStyle: string }>();
  const writes: string[] = [];
  let failSettings = false;
  const key = (actor: AgentSqlParameter, owner: AgentSqlParameter) =>
    JSON.stringify([actor, owner]);
  const query: AgentSqlExecutor["query"] = async (sql, params = []) => {
    if (sql.includes("SELECT u.id")) {
      const id = users.get(key(params[0], params[1]));
      return {
        rows: id
          ? [{ id, settings_user_id: settings.has(id) ? id : null }]
          : [],
        affectedRows: 0,
      };
    }
    if (sql.startsWith("INSERT INTO agent_users")) {
      writes.push("user");
      const pair = key(params[1], params[2]);
      if (!users.has(pair)) users.set(pair, String(params[0]));
    } else if (sql.startsWith("INSERT INTO user_settings")) {
      writes.push("settings");
      if (failSettings) throw Error("settings unavailable");
      expect(sql).toContain(
        "ON DUPLICATE KEY UPDATE user_id = user_settings.user_id"
      );
      const id = users.get(key(params[0], params[1]));
      if (id && !settings.has(id))
        settings.set(id, { writingStyle: "default" });
    } else throw Error("Unexpected SQL: " + sql);
    return { rows: [], affectedRows: 1 } satisfies AgentSqlResult;
  };
  const database: AgentSqlDatabase = {
    query,
    transaction: async (work) => {
      const savedUsers = new Map(users),
        savedSettings = new Map(settings);
      try {
        return await work({ query });
      } catch (error) {
        users.clear();
        settings.clear();
        for (const [k, v] of savedUsers) users.set(k, v);
        for (const [k, v] of savedSettings) settings.set(k, v);
        throw error;
      }
    },
  };
  return {
    database,
    users,
    settings,
    writes,
    key,
    fail: () => {
      failSettings = true;
    },
  };
}

describe("agent identity settings initialization", () => {
  it("restores missing settings for an existing user without changing its identity", async () => {
    const f = fixture();
    f.users.set(f.key("actor", "owner"), "existing");
    expect(await resolveAgentUserId(f.database, "actor", "owner")).toBe(
      "existing"
    );
    expect(f.settings.has("existing")).toBe(true);
    expect(f.writes).toEqual(["settings"]);
  });
  it("preserves saved preferences and performs no writes when settings exist", async () => {
    const f = fixture();
    f.users.set(f.key("actor", "owner"), "existing");
    f.settings.set("existing", { writingStyle: "my saved style" });
    await resolveAgentUserId(f.database, "actor", "owner");
    await resolveAgentUserId(f.database, "actor", "owner");
    expect(f.settings.get("existing")).toEqual({
      writingStyle: "my saved style",
    });
    expect(f.writes).toEqual([]);
  });
  it("still creates a new identity and settings together", async () => {
    const f = fixture();
    const id = await resolveAgentUserId(f.database, "actor", "owner");
    expect(f.users.get(f.key("actor", "owner"))).toBe(id);
    expect(f.settings.has(id)).toBe(true);
    expect(await resolveAgentUserId(f.database, "actor", "owner")).toBe(id);
    expect(f.writes).toEqual(["user", "settings"]);
  });
  it("repairs only the exact actor/owner pair", async () => {
    const f = fixture();
    f.users.set(f.key("actor", "self"), "self-id");
    f.users.set(f.key("actor", "client"), "client-id");
    f.settings.set("self-id", { writingStyle: "private style" });
    expect(await resolveAgentUserId(f.database, "actor", "client")).toBe(
      "client-id"
    );
    expect(f.settings.get("self-id")).toEqual({
      writingStyle: "private style",
    });
    expect(f.settings.has("client-id")).toBe(true);
  });
  it("deduplicates concurrent repairs without replacing the identity", async () => {
    const f = fixture();
    f.users.set(f.key("actor", "owner"), "existing");
    expect(
      await Promise.all([
        resolveAgentUserId(f.database, "actor", "owner"),
        resolveAgentUserId(f.database, "actor", "owner"),
      ])
    ).toEqual(["existing", "existing"]);
    expect(f.settings.size).toBe(1);
    expect(f.users.size).toBe(1);
  });
  it("does not hide a failed repair and can retry without changing existing data", async () => {
    const f = fixture();
    f.users.set(f.key("actor", "owner"), "existing");
    f.fail();
    await expect(
      resolveAgentUserId(f.database, "actor", "owner")
    ).rejects.toThrow("settings unavailable");
    expect(f.users.get(f.key("actor", "owner"))).toBe("existing");
    expect(f.settings.has("existing")).toBe(false);
  });
  it("rolls back new-user creation if settings initialization fails", async () => {
    const f = fixture();
    f.fail();
    await expect(
      resolveAgentUserId(f.database, "actor", "owner")
    ).rejects.toThrow("settings unavailable");
    expect(f.users.size).toBe(0);
    expect(f.settings.size).toBe(0);
  });
});
