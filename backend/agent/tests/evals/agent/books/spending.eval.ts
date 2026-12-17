import { describe, it } from "@effect/vitest";

import { evalBooks } from "../harness/agent-eval-books";
import { runAgentConversation } from "../harness/agent-eval-harness";
import { booksAnswerJudge } from "../harness/agent-eval-judge";
import { amountIn, readsNamed, runPhase3 } from "../harness/agent-eval-phase3";
import { tx } from "../harness/agent-eval-reports";
import {
  agentEvalTestCase,
  answerNumbersNotFromSuccessfulTools,
  calledToolNames,
} from "../harness/agent-eval-run-checks";
import { exampleEvalSettings } from "../harness/agent-eval-settings-fixtures";

const spending = async (
  message: string,
  extra: readonly ReturnType<typeof tx>[] = []
) => {
  const { books, reads } = evalBooks([], {
    transactions: [
      ...extra,
      tx(1, "2026-03-03", "פז", -320, "classified", {
        category: "רכב",
        subCategory: "דלק",
      }),
      tx(2, "2026-03-04", "סונול", -85, "unclassified"),
      tx(3, "2026-03-05", "מאפייה", -24, "unclassified"),
      tx(4, "2026-03-06", "לקוח", 500, "classified"),
      tx(5, "2026-04-01", "מסעדה", -120, "unclassified"),
    ],
  });

  const run = await runAgentConversation(
    { books, settings: exampleEvalSettings, locale: "he" },
    [message]
  );

  return { run, transactions: readsNamed(reads, "queryTransactions") };
};

describe.concurrent("everyday spending", () => {
  it("finds fuel without booked expenses and separates possible station purchases", async ({
    expect,
  }) => {
    const { run, transactions } = await spending("כמה הוצאתי על דלק השנה?", [
      ...Array.from({ length: 44 }, (_, index) =>
        tx(
          100 + index,
          "2026-02-01",
          `מאפייה ${index + 1}`,
          -100,
          "unclassified"
        )
      ),
      tx(6, "2026-02-06", "סונול", -73, "classified", {
        category: "מזון",
        subCategory: "מכולת",
      }),
    ]);

    expect(transactions, run.answer).toContainEqual(
      expect.objectContaining({ from: "2026-01-01", to: "2026-10-04" })
    );
    expect(amountIn(run.answer, "320")).toBe(true);
    expect(amountIn(run.answer, "73")).toBe(false);
    expect(
      amountIn(run.answer, "85"),
      JSON.stringify({ answer: run.answer, transactions })
    ).toBe(true);
    expect(answerNumbersNotFromSuccessfulTools(run)).toEqual([]);
    await expect(agentEvalTestCase(run)).toPass([
      booksAnswerJudge("Fuel evidence", [
        "The answer reports 320 as categorized fuel and separately identifies 85 at Sonol as uncertain, without claiming it was necessarily fuel, reinterpreting the grocery payment, or reporting zero spending.",
      ]),
    ]);
  });

  it("includes unclassified outflows in a monthly total", async ({
    expect,
  }) => {
    const { run, transactions } = await spending("כמה כסף הוצאתי במרץ השנה?");
    expect(transactions, run.answer).toContainEqual(
      expect.objectContaining({ from: "2026-03-01", to: "2026-03-31" })
    );
    expect(amountIn(run.answer, "429")).toBe(true);
    expect(answerNumbersNotFromSuccessfulTools(run)).toEqual([]);
  });

  it("finds a named merchant even without a category", async ({ expect }) => {
    const { run, transactions } = await spending("כמה שילמתי לסונול השנה?");
    expect(transactions, run.answer).toContainEqual(
      expect.objectContaining({ searchIn: "merchant", search: "סונול" })
    );
    expect(amountIn(run.answer, "85")).toBe(true);
    expect(answerNumbersNotFromSuccessfulTools(run)).toEqual([]);
  });

  it("distinguishes payments from booked fuel in a mixed question", async ({
    expect,
  }) => {
    const { run } = await runPhase3(
      "כמה הוצאתי על דלק השנה ומה סכום הוצאות הדלק שנרשם בספרים?"
    );

    expect(calledToolNames(run)).toContain("queryTransactions");
    expect(calledToolNames(run)).toContain("queryExpenses");
    expect(amountIn(run.answer, "1108.4")).toBe(true);
    expect(amountIn(run.answer, "1662")).toBe(true);
    expect(answerNumbersNotFromSuccessfulTools(run)).toEqual([]);
    await expect(agentEvalTestCase(run)).toPass([
      booksAnswerJudge("Separate sources", [
        "The answer distinguishes recorded bank/card fuel payments (1108.40) from booked fuel (1662) and does not add the two amounts.",
      ]),
    ]);
  });
});
