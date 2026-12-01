import type { ModelMessage } from "ai";

import type {
  AgentChatMessage,
  AgentChatMessagePart,
} from "@/lib/agent-chat/conversation/agent-chat-messages";

import type { UserProfileSnapshot } from "../../core/ports/profile-memory";

/** Explicit allowlist: a UI snapshot's runtime extras must never enter model memory. */
export const profileModelView = (
  snapshot: UserProfileSnapshot,
  includeHistory = false
) => ({
  businessNumber: snapshot.businessNumber,
  version: {
    person: snapshot.version.person,
    business: snapshot.version.business,
  },
  fields: snapshot.fields.map(({ key, scope, value, state }) => ({
    key,
    scope,
    value,
    state,
  })),
  facts: snapshot.facts
    .filter((fact) => includeHistory || fact.status === "active")
    .map((fact) => ({
      id: fact.id,
      field_key: fact.field_key,
      scope_kind: fact.scope_kind,
      statement: fact.statement,
      value_text: fact.value_text,
      status: fact.status,
      effective_date: fact.effective_date,
      date_precision: fact.date_precision,
      valid_to_text: fact.valid_to_text,
      ...(includeHistory ? { recorded_at: fact.recorded_at } : {}),
    })),
  missing: [...snapshot.missing],
  historyAvailable: snapshot.facts.some((fact) => fact.status !== "active"),
});

const oldProfileSections =
  /<(?:onboarding_profile|current_profile)>[\s\S]*?<\/(?:onboarding_profile|current_profile)>/gu;

/** Stored transcripts remain intact; only one settings context reaches the model. */
export const profileContextHistory = (
  messages: AgentChatMessage[]
): AgentChatMessage[] => {
  const latestContext = messages.findLastIndex((message) =>
    message.parts.some((part) => part.type === "data-userContext")
  );
  return messages.map((message, index) => ({
    ...message,
    parts: message.parts.flatMap<AgentChatMessagePart>((part) =>
      part.type === "tool-readUserProfile" && part.state === "output-available"
        ? [
            {
              ...part,
              output: {
                businessNumber: part.output.businessNumber,
                version: part.output.version,
                fields: [],
                facts: [],
                missing: [],
                historyAvailable: true,
              },
            },
          ]
        : part.type === "tool-updateUserProfile" &&
            part.state === "output-available"
          ? [
              {
                ...part,
                output: {
                  businessNumber: part.output.businessNumber,
                  version: part.output.version,
                  profileOperation: part.output.profileOperation,
                  changedFields: part.output.changedFields ?? [],
                  changedFactCount: part.output.changedFactCount ?? 0,
                },
              },
            ]
          : part.type !== "data-userContext"
            ? [part]
            : index !== latestContext
              ? []
              : [
                  {
                    ...part,
                    data: {
                      text: part.data.text
                        .replace(oldProfileSections, "")
                        .trim(),
                    },
                  },
                ]
    ),
  }));
};

/** Old profile tool payloads are audit data, not another current profile. */
export const profileModelMessages = (
  messages: ModelMessage[],
  currentProfile = ""
): ModelMessage[] => {
  const compacted = messages.map((message): ModelMessage =>
    message.role !== "tool"
      ? message
      : {
          ...message,
          content: message.content.map((part) => {
            if (
              part.type !== "tool-result" ||
              !["readUserProfile", "updateUserProfile"].includes(
                part.toolName
              ) ||
              !["json", "text", "content"].includes(part.output.type)
            )
              return part;
            return {
              ...part,
              output: {
                type: "json" as const,
                value: {
                  compactedProfileRecord: true,
                  operation: part.toolName,
                  instruction:
                    "This historical operation completed. Use the current server profile; readUserProfile with includeHistory=true retrieves dated facts when needed. Never restore facts from obsolete records.",
                },
              },
            };
          }),
        }
  );
  if (!currentProfile.trim()) return compacted;
  const before = compacted.findLastIndex((message) => message.role === "user");
  const index = before < 0 ? compacted.length : before;
  return [
    ...compacted.slice(0, index),
    { role: "user", content: currentProfile },
    ...compacted.slice(index),
  ];
};
