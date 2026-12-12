import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { Effect, Option } from "effect";
import { describe, expect, it, vi } from "vitest";

import { JourneyTimingLog } from "../../../../backend/shared/observability/journey-timing";

describe("journey timing filesystem", () => {
  it("appends and reads journey timings through the Node filesystem layer", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-journey-"));
    const file = path.join(directory, "timings.jsonl");

    const timing = {
      journey: "chat-server-prep" as const,
      ms: 123,
      at: "2026-12-13T00:00:00.000Z",
      details: { phase: "session" },
    };

    vi.stubEnv("JOURNEY_TIMINGS_FILE", file);

    try {
      const result = await Effect.runPromise(
        Effect.gen(function* roundtripJourneyTimings() {
          const log = yield* JourneyTimingLog;
          const missing = yield* log.readAll;
          yield* log.append(timing);
          yield* log.append({ ...timing, ms: 456 });
          const rows = yield* log.readAll;

          return { file: log.file, missing, rows };
        }).pipe(Effect.provide(JourneyTimingLog.layer))
      );

      expect(result.file).toBe(file);
      expect(Option.isNone(result.missing)).toBeTruthy();
      expect(Option.getOrThrow(result.rows)).toStrictEqual([
        timing,
        { ...timing, ms: 456 },
      ]);
      await expect(readFile(file, "utf-8")).resolves.toBe(
        `${JSON.stringify(timing)}\n${JSON.stringify({ ...timing, ms: 456 })}\n`
      );
    } finally {
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
  });
});
