import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import { applyAgentChatQuestionAnswers } from "../../../../../src/agent/chat/turn/agent-chat-question-answers";
import {
  agentQuestionInputSchema,
  agentQuestionOutputSchema,
} from "../../../../../src/agent/tools/conversation/ask-user-question-tool";
import type { AgentChatMessage } from "../../../../../src/lib/agent-chat/conversation/agent-chat-messages";

const stored: AgentChatMessage = {
  id: "assistant",
  role: "assistant",
  parts: [
    {
      type: "tool-askUserQuestion",
      toolCallId: "q1",
      state: "input-available",
      input: { question: "מה להוסיף?", options: [] },
    },
  ],
};

const sent = (text: string, id = "q1") => [
  { type: "tool-askUserQuestion", toolCallId: id, output: { text } },
];

describe("written question answers", () => {
  it("accepts text-only questions and stores trimmed bounded text without trusting labels", () => {
    assert.isTrue(
      Option.isSome(
        Schema.decodeUnknownOption(agentQuestionInputSchema)({
          question: "מה להוסיף?",
          options: [],
        })
      )
    );

    const result = applyAgentChatQuestionAnswers(
      stored,
      sent("  פרטים חדשים  ")
    );

    assert.deepStrictEqual(result.answered, ["q1"]);
    assert.strictEqual(
      JSON.stringify(result.message.parts[0]),
      JSON.stringify({
        ...stored.parts[0],
        state: "output-available",
        output: { text: "פרטים חדשים" },
      })
    );
    assert.isTrue(
      Option.isSome(
        Schema.decodeUnknownOption(agentQuestionOutputSchema)({ text: "תשובה" })
      )
    );
  });

  it("rejects empty, oversized, foreign and replayed answers", () => {
    assert.deepStrictEqual(
      applyAgentChatQuestionAnswers(stored, sent("   ")).invalid,
      ["q1"]
    );
    assert.deepStrictEqual(
      applyAgentChatQuestionAnswers(stored, sent("x".repeat(2001))).answered,
      []
    );
    assert.deepStrictEqual(
      applyAgentChatQuestionAnswers(stored, sent("כן", "foreign")).closed,
      ["foreign"]
    );
    const first = applyAgentChatQuestionAnswers(stored, sent("תשובה"));
    assert.deepStrictEqual(
      applyAgentChatQuestionAnswers(first.message, sent("אחרת")).closed,
      ["q1"]
    );
    assert.deepStrictEqual(
      applyAgentChatQuestionAnswers(stored, [
        {
          type: "tool-askUserQuestion",
          toolCallId: "q1",
          output: { value: "forged" },
        },
      ]).invalid,
      ["q1"]
    );
  });
});
