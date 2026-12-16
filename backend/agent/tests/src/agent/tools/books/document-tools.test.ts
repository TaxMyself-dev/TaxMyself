import { asSchema, validateUIMessages } from "ai";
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
  it.each([
    {
      tool: "createClient",
      validate: asSchema(appAgentTools.createClient.inputSchema).validate,
      input: { name: "Test" },
    },
    {
      tool: "updateClient",
      validate: asSchema(appAgentTools.updateClient.inputSchema).validate,
      input: {
        clientRowId: 4,
        changes: { email: "new@example.com" },
        expected: { email: "" },
      },
    },
  ] as const)("$tool requires a business number", async ({ validate, input }) => {
    expect((await validate?.(input))?.success).toBe(false);
    expect(
      (await validate?.({ ...input, businessNumber: "123456789" }))?.success
    ).toBe(true);
  });

  it("requires customer approval and denies suggested follow-up writes", () => {
    expect(agentToolNeedsApproval("createClient")).toBe(true);
    expect(agentToolNeedsApproval("saveDocumentDraft")).toBe(false);
    expect(agentToolLeavesNoTrace("saveDocumentDraft")).toBe(false);
    expect(
      agentChatToolApproval(
        { toolName: "createClient", input: { businessNumber: "123456789", name: "Test" } },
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
      { businessNumber: "123456789", name: "Test" },
      { context, toolCallId: "call", messages: [] }
    );
    expect(create).toHaveBeenCalledWith({
      businessNumber: "123456789",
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

describe("historical payment tool inputs", () => {
  it.each(["bit", "ביט"])(
    "still reads stored %s calls after payment-contract clarification",
    async (paymentMethod) => {
      const messages = [
        {
          id: "legacy-bit",
          role: "assistant",
          parts: [
            {
              type: "tool-prepareDocumentDraft",
              toolCallId: "legacy-payment",
              state: "output-available",
              input: {
                businessNumber: "123456789",
                docType: "RECEIPT",
                docData: {},
                linesData: [],
                paymentData: [{ paymentMethod, appName: "Bit" }],
              },
              output: { missing: ["paymentData[0].paymentMethod"], errors: [] },
            },
          ],
        },
      ];
      await expect(
        validateUIMessages({ messages, tools: appAgentTools })
      ).resolves.toEqual(messages);
    }
  );
});

describe("customer update tool", () => {
  it("requires approval and passes the exact patch with a server replay key", async () => {
    expect(agentToolNeedsApproval("updateClient")).toBe(true);
    expect(
      agentChatToolApproval(
        { toolName: "updateClient", input: {} },
        {} as never
      )
    ).toBe("user-approval");
    expect(
      agentChatToolApproval(
        { toolName: "updateClient", input: {} },
        {} as never,
        "follow-up"
      )
    ).toMatchObject({ type: "denied" });
    const update = vi.fn(() =>
      Effect.succeed({ status: "updated", clientRowId: 4 })
    );
    const input = {
      clientRowId: 4,
      businessNumber: "123456789",
      changes: { email: "new@example.com" },
      expected: { email: "" },
    };
    const execute = appAgentTools.updateClient.execute! as (
      input: unknown,
      options: unknown
    ) => Promise<unknown>;
    await execute(input, {
      context: { conversationId: "chat", books: { updateClient: update } },
      toolCallId: "edit",
      messages: [],
    });
    expect(update).toHaveBeenCalledWith({
      ...input,
      operationId: agentToolCallKey("chat", "edit"),
    });
  });
});
