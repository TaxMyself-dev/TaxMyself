import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { describe, it, expect } from "vitest";

import { profileTurnTiming } from "@/agent/chat/turn/profile-turn-timing.server";

import type { JourneyTiming } from "../../../../../backend/shared/observability/journey-timing";

describe("request-correlated timing", () => {
  it("counts failed HTTP attempts independently of successful model steps without logging prompts", async () => {
    const events: JourneyTiming[] = [];
    const timing = profileTurnTiming(
      "request-opaque",
      performance.now(),
      (event) => {
        events.push(event);
      }
    );
    let tries = 0;
    const model = timing.wrap(
      new MockLanguageModelV4({
        doStream: async () => {
          if (++tries === 1) throw new Error("private backend detail");
          return {
            stream: convertArrayToReadableStream([
              { type: "stream-start", warnings: [] },
            ]),
          };
        },
      })
    );
    await expect(
      model.doStream({
        prompt: [
          {
            role: "user",
            content: [{ type: "text", text: "PRIVATE_QUESTION" }],
          },
        ],
      })
    ).rejects.toThrow();
    await model.doStream({ prompt: [] });
    timing.emit("first_text");
    timing.emit("answer_saved");
    expect(events.map((event) => event.details?.phase)).toEqual([
      "provider_start",
      "provider_error",
      "provider_start",
      "provider_ready",
      "first_text",
      "answer_saved",
    ]);
    expect(events[2]?.details?.attempt).toBe(2);
    expect(JSON.stringify(events)).not.toMatch(
      /PRIVATE_QUESTION|private backend detail/
    );
  });
});
