import type {
  LanguageModelV4,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AiCostCall } from "../../src/ai-costs/ai-costs.contract";
import { costModel, costUnits } from "../src/agent/core/model/agent-cost-model";

const record = vi.fn<(call: AiCostCall) => Promise<void>>();

const usage = {
  inputTokens: { total: 100, noCache: 20, cacheRead: 80, cacheWrite: 0 },
  outputTokens: { total: 30, text: 10, reasoning: 20 },
};

const generated: LanguageModelV4GenerateResult = {
  usage,
  content: [],
  finishReason: { unified: "stop", raw: "stop" },
  warnings: [],
};

describe("model cost capture", () => {
  beforeEach(() => {
    record.mockReset();
    record.mockResolvedValue();
  });

  it("does not count cached input and reasoning twice", () => {
    expect(costUnits(usage)).toStrictEqual({
      input: 20,
      cache_read: 80,
      output: 30,
    });
  });

  it("rejects inconsistent totals instead of fabricating usage", () => {
    expect(
      costUnits({
        ...usage,
        inputTokens: { ...usage.inputTokens, cacheRead: 101 },
      })
    ).toBeUndefined();
  });

  it("captures each transport attempt, including a failed call", async () => {
    const doGenerate = vi
      .fn<LanguageModelV4["doGenerate"]>()
      .mockResolvedValueOnce(generated)
      .mockRejectedValueOnce(new Error("transport"));

    const model: LanguageModelV4 = {
      specificationVersion: "v4",
      provider: "openai",
      modelId: "test-model",
      supportedUrls: {},
      doGenerate,
      doStream: vi.fn<LanguageModelV4["doStream"]>(),
    };

    const measured = costModel(model, "answer", "conversation-1", record);

    await measured.doGenerate({ prompt: [] });
    await expect(measured.doGenerate({ prompt: [] })).rejects.toThrow(
      "transport"
    );

    expect(record.mock.calls.map(([event]) => event.status)).toStrictEqual([
      "pending",
      "completed",
      "pending",
      "unknown",
    ]);
    expect(record.mock.calls[0]?.[0].id).not.toBe(record.mock.calls[2]?.[0].id);
  });

  it("captures streaming usage before forwarding finish", async () => {
    const stream = new ReadableStream<LanguageModelV4StreamPart>({
      start(controller) {
        controller.enqueue({
          type: "finish",
          usage,
          finishReason: { unified: "stop", raw: "stop" },
        });
        controller.close();
      },
    });

    const model: LanguageModelV4 = {
      specificationVersion: "v4",
      provider: "openai",
      modelId: "test",
      supportedUrls: {},
      doGenerate: vi.fn<LanguageModelV4["doGenerate"]>(),
      doStream: vi
        .fn<LanguageModelV4["doStream"]>()
        .mockResolvedValue({ stream }),
    };

    const result = await costModel(
      model,
      "answer",
      "conversation-1",
      record
    ).doStream({ prompt: [] });

    const reader = result.stream.getReader();

    await reader.read();
    await reader.read();

    expect(record.mock.calls.map(([event]) => event.status)).toStrictEqual([
      "pending",
      "completed",
    ]);
  });

  it("preserves provider cache-write lifetimes", () => {
    expect(
      costUnits({
        ...usage,
        raw: {
          input_tokens: 100,
          output_tokens: 30,
          input_tokens_details: {
            cached_tokens: 20,
            cache_write_tokens: 30,
            cache_write_tokens_details: {
              ttl_30m_tokens: 10,
              ttl_12h_tokens: 20,
            },
          },
        },
      })
    ).toStrictEqual({
      input: 50,
      cache_read: 20,
      output: 30,
      cache_write_30m: 10,
      cache_write_12h: 20,
    });
  });
});
