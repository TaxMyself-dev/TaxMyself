// OpenAI totals include cached input and reasoning output. Do not add either twice.
export function openAiUnits(
  usage: any,
  chat = false,
): Record<string, number> | undefined {
  const input = chat ? usage?.prompt_tokens : usage?.input_tokens;
  const output = chat ? usage?.completion_tokens : usage?.output_tokens;
  const cached =
    (chat ? usage?.prompt_tokens_details : usage?.input_tokens_details)
      ?.cached_tokens ?? 0;
  if (
    ![input, output, cached].every((v) => Number.isSafeInteger(v) && v >= 0) ||
    cached > input
  )
    return undefined;
  return { input: input - cached, cache_read: cached, output };
}
