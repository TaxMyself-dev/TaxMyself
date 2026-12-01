import { describe, it, expect } from "vitest";

import type { UserProfileSnapshot } from "@/agent/core/ports/profile-memory";
import {
  profileModelView,
  profileContextHistory,
  profileModelMessages,
} from "@/agent/tools/profile/profile-model-context";
import type { AgentChatMessage } from "@/lib/agent-chat/conversation/agent-chat-messages";

const fact = (index: number) => ({
  id: "fact-" + index,
  field_key: null,
  scope_kind: "business",
  statement: "אני מנהל עסק נגרות ועובד מהבית בתחום עבודות העץ",
  value_text: null,
  status: "active",
  effective_date: null,
  date_precision: "unknown",
  valid_to_text: null,
  recorded_at: "2026-12-01",
});
const snapshot: UserProfileSnapshot = {
  businessNumber: "111",
  version: { person: 20, business: 20 },
  story: {
    person: "",
    business: "",
    narrative: "PRIVATE_ARCHIVE".repeat(2000),
  },
  fields: [],
  facts: Array.from({ length: 24 }, (_, index) => fact(index)),
  missing: ["employees"],
};

describe("canonical model memory projection", () => {
  it("allowlists current facts without leaking UI/audit/runtime extras", () => {
    const runtime = {
      ...snapshot,
      turns: [{ source_text: "PRIVATE_ARCHIVE".repeat(2000) }],
      owner_uid: "PRIVATE_OWNER",
      approved: "PRIVATE_SUMMARY",
    };
    const view = profileModelView(runtime);
    expect(view.facts).toHaveLength(24);
    expect(view.version).toEqual(snapshot.version);
    expect(JSON.stringify(view)).not.toMatch(/PRIVATE_/);
    expect(JSON.stringify(view).length).toBeLessThan(
      JSON.stringify(runtime).length / 4
    );
  });
  it("keeps dated history available explicitly, while current context excludes it", () => {
    const changed = {
      ...snapshot,
      facts: [
        fact(0),
        {
          ...fact(1),
          status: "superseded",
          effective_date: "2025-01",
          valid_to_text: "2026-01",
        },
      ],
    };
    expect(profileModelView(changed).facts.map((f) => f.id)).toEqual([
      "fact-0",
    ]);
    expect(profileModelView(changed).historyAvailable).toBe(true);
    expect(profileModelView(changed, true).facts[1]).toMatchObject({
      id: "fact-1",
      effective_date: "2025-01",
      valid_to_text: "2026-01",
    });
  });
  it("removes repeated snapshots even in six recent messages, without changing storage", () => {
    const messages: AgentChatMessage[] = Array.from({ length: 3 }, (_, i) => ({
      id: "u" + i,
      role: "user",
      parts: [
        {
          type: "data-userContext",
          data: {
            text:
              "settings-" +
              i +
              "<onboarding_profile>" +
              JSON.stringify(snapshot) +
              "</onboarding_profile>",
          },
        },
        {
          type: "text",
          text: i === 2 ? "מה אתה צריך לדעת עליי כדי לסווג נכון?" : "אני נגר",
        },
      ],
    }));
    const original = JSON.stringify(messages);
    const cleaned = profileContextHistory(messages);
    expect(JSON.stringify(cleaned)).not.toContain("PRIVATE_ARCHIVE");
    expect(
      cleaned
        .flatMap((m) => m.parts)
        .filter((part) => part.type === "data-userContext")
    ).toHaveLength(1);
    expect(cleaned[2]?.parts).toContainEqual({
      type: "text",
      text: "מה אתה צריך לדעת עליי כדי לסווג נכון?",
    });
    expect(JSON.stringify(messages)).toBe(original);
  });
  it("replaces old tool snapshots with receipts and injects exactly one fresh profile", () => {
    const messages = profileModelMessages(
      [
        { role: "user", content: "אני עובד מהבית" },
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "old",
              toolName: "updateUserProfile",
              output: {
                type: "json",
                value: { story: "OLD_PERSONAL_DATA", facts: [] },
              },
            },
          ],
        },
        { role: "user", content: "מחקתי פרט. מה אתם יודעים עכשיו?" },
      ],
      "<onboarding_profile>FRESH_CANONICAL_STATE</onboarding_profile>"
    );
    expect(JSON.stringify(messages)).not.toContain("OLD_PERSONAL_DATA");
    expect(
      JSON.stringify(messages).match(/FRESH_CANONICAL_STATE/g)
    ).toHaveLength(1);
    expect(messages.at(-1)).toEqual({
      role: "user",
      content: "מחקתי פרט. מה אתם יודעים עכשיו?",
    });
  });
});
