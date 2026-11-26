import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";

import { agentChatToolApproval } from "@/agent/core/tool-runtime/agent-tool-approval";
import { agentToolCallKey } from "@/agent/core/tool-runtime/agent-tool-idempotency";
import {
  agentToolNeedsApproval,
  agentToolLeavesNoTrace,
} from "@/agent/core/tool-runtime/agent-tool-traits";
import { appAgentTools } from "@/agent/core/tool-runtime/app-agent-tools";

describe("document tools boundaries", () => {
  it("requires customer approval and denies suggested follow-up writes", () => {
    expect(agentToolNeedsApproval("createClient")).toBe(true);
    expect(agentToolNeedsApproval("saveDocumentDraft")).toBe(false);
    expect(agentToolLeavesNoTrace("saveDocumentDraft")).toBe(false);
    expect(
      agentChatToolApproval(
        { toolName: "createClient", input: { name: "Test" } },
        {} as never
      )
    ).toBe("user-approval");
    expect(
      agentChatToolApproval(
        { toolName: "saveDocumentDraft", input: {} },
        {} as never,
        "follow-up"
      )
    ).toMatchObject({ type: "denied" });
    expect(Object.keys(appAgentTools)).not.toContain("issueDocument");
  });

  it("derives customer operation keys from the conversation and original tool call", async () => {
    const create = vi.fn(() =>
      Effect.succeed({ status: "created", clientRowId: 1 })
    );
    const context = {
      conversationId: "conversation",
      books: { createClient: create },
    };
    const execute = appAgentTools.createClient.execute! as (
      input: unknown,
      options: unknown
    ) => Promise<unknown>;
    await execute(
      { name: "Test" },
      { context, toolCallId: "call", messages: [] }
    );
    expect(create).toHaveBeenCalledWith({
      name: "Test",
      operationId: agentToolCallKey("conversation", "call"),
    });
  });

  it("saves against the user's exact version and server-derived replay key", async () => {
    const save = vi.fn(() =>
      Effect.succeed({ status: "saved", draftId: 7, issued: false })
    );
    const input = {
      businessNumber: "b",
      docType: "RECEIPT",
      draftId: 7,
      version: 2,
      docData: { sendEmailToRecipient: false },
      linesData: [],
      paymentData: [],
    };
    const execute = appAgentTools.saveDocumentDraft.execute! as (
      input: unknown,
      options: unknown
    ) => Promise<unknown>;
    await expect(
      execute(input, {
        context: { conversationId: "chat", books: { saveDocumentDraft: save } },
        toolCallId: "save",
        messages: [],
      })
    ).resolves.toMatchObject({ draftId: 7, issued: false });
    expect(save).toHaveBeenCalledWith({
      ...input,
      operationId: agentToolCallKey("chat", "save"),
    });
  });
});
