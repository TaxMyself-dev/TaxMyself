import { setTimeout as wait } from "node:timers/promises";

import { assert, describe, it } from "@effect/vitest";
import type { ModelMessage } from "ai";

import { createAgentChatUserSteers } from "../../../../../src/agent/chat/turn/agent-chat-user-steers.server";
import { placeAgentChatUserSteers } from "../../../../../src/agent/chat/turn/agent-chat-user-steers.server";
import { fakeFetchUrl } from "../../../../backend/shared/fixtures/fake-fetch-request";
import { makeFakeSupabaseClient } from "../../../../backend/shared/fixtures/fake-supabase-client";

// A run a stop hook starts after another reads the earlier run's messages
// with each steer where its step read it, so the user's message is not lost
// or moved.

const assistant = (text: string): ModelMessage => ({
  role: "assistant",
  content: text,
});

const user = (text: string): ModelMessage => ({ role: "user", content: text });

describe("agent chat user steers in a run", () => {
  it("a run without steers keeps its messages as they are", () => {
    const messages = [assistant("a"), assistant("b")];

    assert.deepStrictEqual(placeAgentChatUserSteers(messages, []), messages);
  });

  it("each steer goes after the messages its step had answered, in order", () => {
    const [a, b, c] = [assistant("a"), assistant("b"), assistant("c")];
    const [first, second] = [user("רק בחיפה"), user("עד 5000")];

    assert.deepStrictEqual(
      placeAgentChatUserSteers(
        [a, b, c],
        [
          { after: 1, messages: [first] },
          { after: 2, messages: [second] },
        ]
      ),
      [a, first, b, second, c]
    );
  });

  it("a steer read before the run's last step comes after every earlier message", () => {
    const [a, b] = [assistant("a"), assistant("b")];
    const steer = user("רק בחיפה");

    assert.deepStrictEqual(
      placeAgentChatUserSteers([a, b], [{ after: 2, messages: [steer] }]),
      [a, b, steer]
    );
  });
});

it("bounds deferred steer cleanup to the original server claim time", async () => {
  let receive!: (url: URL) => void;
  const requested = new Promise<URL>((resolve) => {
    receive = resolve;
  });
  const client = makeFakeSupabaseClient(
    async (input) => {
      receive(new URL(fakeFetchUrl(input)));
      return Response.json([]);
    },
    { getClaims: async () => ({ data: null, error: null }) }
  );
  createAgentChatUserSteers(
    client,
    "conversation",
    "current-stream",
    "2026-11-30T12:00:00.000Z"
  );
  const url = await requested;
  assert.strictEqual(
    url.searchParams.get("created_at"),
    "lt.2026-11-30T12:00:00.000Z"
  );
  assert.strictEqual(url.searchParams.get("stream_id"), "neq.current-stream");
});
it("can retain old steers when no reliable claim timestamp is available", async () => {
  let requests = 0;
  const client = makeFakeSupabaseClient(
    async () => {
      requests += 1;
      return Response.json([]);
    },
    { getClaims: async () => ({ data: null, error: null }) }
  );
  createAgentChatUserSteers(client, "conversation", "current-stream", false);
  await wait(20);
  assert.strictEqual(requests, 0);
});
