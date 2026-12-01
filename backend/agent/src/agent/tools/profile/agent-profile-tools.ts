import { tool } from "ai";
import { Schema } from "effect";

import { toStandardSchema } from "../../../../backend/shared/schema/standard-schema";
import type { AgentToolContext } from "../../core/tool-runtime/agent-tool-context";
import { agentToolContextSchema } from "../../core/tool-runtime/agent-tool-context";
import { agentToolCallKey } from "../../core/tool-runtime/agent-tool-idempotency";
import { currentProfileSources } from "./agent-profile-surface";
import { profileModelView } from "./profile-model-context";

const nullableText = Schema.NullOr(Schema.String);

const fact = Schema.Struct({
  field: Schema.NullOr(
    Schema.Literals([
      "preferred_name",
      "employment",
      "activity",
      "business_stage",
      "registration",
      "workplace",
      "vehicle",
      "employees",
      "partners",
      "international",
      // Historical stored tool calls; normalized to field=null.
      "current_need",
    ])
  ),
  scope: Schema.Literals(["person", "business"]),
  statement: Schema.String,
  value: nullableText,
  state: Schema.Literals(["known", "unknown", "skipped", "not_applicable"]),
  replaces: Schema.optionalKey(nullableText),
  change: Schema.Literals(["add", "transition", "correction"]),
  effectiveDate: Schema.optionalKey(nullableText),
  precision: Schema.Literals(["day", "month", "unknown"]),
  evidence: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  invalidates: Schema.optionalKey(Schema.Array(Schema.String)),
  workplaceModes: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(Schema.Literals(["home", "office", "field", "other"]))
    )
  ),
});

const profilePort = (context: AgentToolContext) => {
  const port = context.profileMemory;

  if (!port) {
    throw new Error(
      "AGENT_PROFILE_UNAVAILABLE: Profile memory is unavailable; do not claim a save."
    );
  }

  return port;
};

export const readUserProfileTool = tool({
  description:
    "Read current personal/business facts, IDs, versions and missing fields. includeHistory=true adds dated/superseded facts. Read before updates unless this request supplies a fresh verified profile. Shared across chat/onboarding. Owner-only; delegates cannot access it.",
  inputSchema: toStandardSchema(
    Schema.Struct({
      businessNumber: Schema.String,
      includeHistory: Schema.optionalKey(Schema.Boolean),
    })
  ),
  contextSchema: agentToolContextSchema,
  execute: async ({ businessNumber, includeHistory }, { context }) => {
    if (
      context.profileBusiness !== undefined &&
      context.profileBusiness !== businessNumber
    ) {
      throw new Error(
        "AGENT_PROFILE_BUSINESS_MISMATCH: Use the business chosen for this interface."
      );
    }

    return profileModelView(
      await profilePort(context).read(businessNumber),
      includeHistory
    );
  },
});

export const updateUserProfileTool = tool({
  description:
    "Apply focused changes to the shared profile using the version and fact IDs just read. Facts are grounded ONLY in exact evidence from the current user message (server supplied). A short yes/no answers the last assistant question, never an older question. field=null stores any other relevant narrative detail, including voluntarily shared needs and goals. current_need is a retired key accepted only for historical tool compatibility; use field=null for new needs and goals. Transition preserves the past; correction marks the old fact erroneous. Registration/workplace transitions require the actual effective date (YYYY-MM allowed); never invent a day. WorkplaceModes describes all continuing locations. For unknown/skipped use the user's explicit uncertainty/deferral. forget_facts deletes IDs without asserting their opposite; forget_all clears profile memory across owned businesses, not chat/accounting records/backups. Return success before claiming anything saved/deleted. A version conflict requires rereading and reevaluating the same current message.",
  inputSchema: toStandardSchema(
    Schema.Struct({
      businessNumber: Schema.String,
      version: Schema.Struct({ person: Schema.Int, business: Schema.Int }),
      intent: Schema.Literals(["share", "defer", "forget_facts", "forget_all"]),
      facts: Schema.Array(fact).check(Schema.isMaxLength(30)),
      forgetIds: Schema.optionalKey(
        Schema.Array(Schema.String).check(Schema.isMaxLength(50))
      ),
    })
  ),
  contextSchema: agentToolContextSchema,
  execute: async (input, { context, toolCallId }) => {
    if (
      context.profileBusiness !== undefined &&
      context.profileBusiness !== input.businessNumber
    ) {
      throw new Error(
        "AGENT_PROFILE_BUSINESS_MISMATCH: Use the business chosen for this interface."
      );
    }

    if (
      context.profileMessage === undefined ||
      context.profileMessage.trim() === ""
    ) {
      throw new Error(
        "AGENT_PROFILE_NO_SOURCE: A new user message is required for profile updates."
      );
    }

    if (
      !input.facts.length &&
      (input.intent === "share" || input.intent === "defer")
    )
      throw new Error(
        "AGENT_PROFILE_NO_CHANGE: Respond without a profile mutation when there is no new fact or explicit deferral."
      );
    const snapshot = await profilePort(context).update({
      businessNumber: input.businessNumber,
      version: input.version,
      message: context.profileMessage,
      extraction: {
        intent: input.intent,
        facts: input.facts.map((entry) => ({
          ...entry,
          field: entry.field === "current_need" ? null : entry.field,
          replaces: entry.replaces ?? null,
          effectiveDate: entry.effectiveDate ?? null,
          invalidates: entry.invalidates ?? [],
          workplaceModes: entry.workplaceModes ?? null,
        })),
        forgetIds: input.forgetIds ?? [],
        clarification: null,
      },
      operationId: agentToolCallKey(context.conversationId, toolCallId),
    });

    return {
      businessNumber: snapshot.businessNumber,
      version: { ...snapshot.version },
      profileOperation: input.intent,
      changedFields: [...new Set(input.facts.map((entry) => entry.field))],
      changedFactCount: input.facts.length,
    };
  },
});

/** Onboarding uses a server-owned source reference; the model never rewrites quotations. */
export const updateCurrentUserProfileTool = tool({
  contextSchema: agentToolContextSchema,
  description:
    updateUserProfileTool.description +
    " For evidence, select source IDs from currentMessageSources in the server profile context. The server binds each ID to its exact current-message segment; never supply rewritten quotations. For a straightforward share/defer with only new facts, include reply: your brief natural response and next useful question, written for AFTER this update succeeds. It is shown only after the server commits. Do not write a separate text response. For corrections, transitions, deletion, ambiguity or any need to inspect the resulting profile, omit reply and continue normally.",
  inputSchema: toStandardSchema(
    Schema.Struct({
      businessNumber: Schema.String,
      version: Schema.Struct({ person: Schema.Int, business: Schema.Int }),
      intent: Schema.Literals(["share", "defer", "forget_facts", "forget_all"]),
      facts: Schema.Array(
        Schema.Struct({
          ...fact.fields,
          evidence: Schema.Array(
            Schema.String.check(Schema.isPattern(/^source-\d+$/u))
          ).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
        })
      ).check(Schema.isMaxLength(30)),
      reply: Schema.optionalKey(
        Schema.NullOr(
          Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1200))
        )
      ),
      forgetIds: Schema.optionalKey(
        Schema.Array(Schema.String).check(Schema.isMaxLength(50))
      ),
    })
  ),
  execute: async (input, options) => {
    const message = options.context.profileMessage;
    if (!message?.trim()) throw new Error("AGENT_PROFILE_NO_SOURCE");
    const sources = new Map(
      currentProfileSources(message).map((source) => [source.id, source.text])
    );
    const resolve = (id: string) => {
      const quote = sources.get(id);
      if (!quote) throw new Error("AGENT_PROFILE_INVALID_SOURCE_REFERENCE");
      return quote;
    };
    const result = await updateUserProfileTool.execute!(
      {
        ...input,
        facts: input.facts.map((entry) => ({
          ...entry,
          evidence: entry.evidence.map(resolve),
        })),
      },
      options
    );
    if (Symbol.asyncIterator in result)
      throw new Error("AGENT_PROFILE_UNEXPECTED_STREAM");
    const canReply =
      (input.intent === "share" || input.intent === "defer") &&
      input.facts.length > 0 &&
      !input.forgetIds?.length &&
      input.facts.every(
        (entry) =>
          entry.change === "add" &&
          !entry.replaces &&
          !entry.invalidates?.length
      );
    return {
      ...result,
      ...(canReply && input.reply?.trim()
        ? { onboardingReply: input.reply.trim() }
        : {}),
    };
  },
});
