/** A reply is eligible only after the sole profile tool returned a successful commit. */
export const onboardingSavedReply = (
  step:
    | {
        toolCalls: readonly { toolName: string; toolCallId: string }[];
        toolResults: readonly {
          toolName: string;
          toolCallId: string;
          output: unknown;
        }[];
      }
    | undefined
): string | undefined => {
  if (
    step?.toolCalls.length !== 1 ||
    step.toolCalls[0]?.toolName !== "updateUserProfile"
  )
    return undefined;
  const result = step.toolResults.find(
    (item) =>
      item.toolCallId === step.toolCalls[0]?.toolCallId &&
      item.toolName === "updateUserProfile"
  );
  const output = result?.output;
  if (
    typeof output !== "object" ||
    output === null ||
    !("onboardingReply" in output) ||
    !("profileOperation" in output) ||
    !("version" in output) ||
    (output.profileOperation !== "share" && output.profileOperation !== "defer")
  )
    return undefined;
  return typeof output.onboardingReply === "string" &&
    output.onboardingReply.trim()
    ? output.onboardingReply
    : undefined;
};
