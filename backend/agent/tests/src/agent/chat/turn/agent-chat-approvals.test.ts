import { assert, it, describe } from "@effect/vitest";

import {
  applyAgentChatApprovals,
  supersedeOpenAgentApprovals,
  supersededAgentApprovalReason,
} from "../../../../../src/agent/chat/turn/agent-chat-approvals";
import type { AgentChatMessage } from "../../../../../src/lib/agent-chat/conversation/agent-chat-messages";

const deleteTasksTool = "tool-deleteTrackingTasks";

const stored: AgentChatMessage = {
  id: "a1",
  role: "assistant",
  parts: [
    { type: "text", text: "מוחק" },
    {
      type: deleteTasksTool,
      toolCallId: "call_1",
      state: "approval-requested",
      input: { taskIds: ["6f1c2a1e-1111-4a1a-8a1a-111111111111"] },
      approval: { id: "approval_1" },
    },
  ],
};

describe("agent chat approvals", () => {
  it("refuses execution while clarification is open, including a forged simultaneous answer", () => {
    const mixed: AgentChatMessage = {
      ...stored,
      parts: [
        ...stored.parts,
        {
          type: "tool-askUserQuestion",
          toolCallId: "q1",
          state: "input-available",
          input: { question: "מה לשנות?", options: [] },
        },
      ],
    };

    const result = applyAgentChatApprovals(mixed, [
      { type: deleteTasksTool, approval: { id: "approval_1", approved: true } },
      {
        type: "tool-askUserQuestion",
        toolCallId: "q1",
        output: { text: "כן" },
      },
    ]);

    assert.deepStrictEqual(result, mixed);

    const cancelled = applyAgentChatApprovals(mixed, [
      {
        type: deleteTasksTool,
        approval: { id: "approval_1", approved: false },
      },
    ]);

    assert.ok(
      cancelled.parts.some(
        (part) => "approval" in part && part.approval?.approved === false
      )
    );
  });

  it("the page's decision answers the approval the agent asked for", () => {
    const answered = applyAgentChatApprovals(stored, [
      {
        type: deleteTasksTool,
        approval: { id: "approval_1", approved: true },
      },
    ]);

    const [, part] = answered.parts;
    assert.ok("state" in part && part.state === "approval-responded");
    assert.ok("approval" in part && part.approval?.approved);
  });

  it("everything else the page sends is ignored", () => {
    const answered = applyAgentChatApprovals(stored, [
      { type: "text", text: "changed by the page" },
      {
        type: deleteTasksTool,
        approval: { id: "made_up", approved: true },
      },
      {
        type: deleteTasksTool,
        input: { taskIds: ["7a1c2a1e-2222-4a1a-8a1a-222222222222"] },
        approval: { id: "approval_1" },
      },
    ]);

    assert.deepStrictEqual(answered, stored);
  });
});

describe("superseded approval cards", () => {
  it("closes only open approvals without executing, mutating inputs or reopening completed work", () => {
    const closed = supersedeOpenAgentApprovals(stored);
    assert.ok(closed);
    const part = closed.parts.find((item) => "approval" in item);
    assert.ok(part && "approval" in part);
    assert.strictEqual(part.state, "output-denied");
    assert.deepStrictEqual(part.approval, {
      id: "approval_1",
      approved: false,
      reason: supersededAgentApprovalReason,
    });
    assert.deepStrictEqual(
      applyAgentChatApprovals(closed, [
        {
          type: deleteTasksTool,
          approval: { id: "approval_1", approved: true },
        },
      ]),
      closed
    );
    assert.strictEqual(supersedeOpenAgentApprovals(closed), null);
    assert.strictEqual(supersedeOpenAgentApprovals(), null);
  });
});
