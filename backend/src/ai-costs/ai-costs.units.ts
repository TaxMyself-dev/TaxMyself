// Pure shared normalization. Input totals include cache reads AND writes.
export function openAiUnits(
  usage: any,
  chat = false,
  model?: string,
): Record<string, number> | undefined {
  const input = chat ? usage?.prompt_tokens : usage?.input_tokens;
  const output = chat ? usage?.completion_tokens : usage?.output_tokens;
  const details = chat
    ? usage?.prompt_tokens_details
    : usage?.input_tokens_details;
  const read = details?.cached_tokens ?? 0,
    write = details?.cache_write_tokens ?? 0;
  const ttl = details?.cache_write_tokens_details;
  const w12 = ttl?.ttl_12h_tokens ?? 0,
    w30 = ttl?.ttl_30m_tokens ?? write - w12;
  if (
    ![input, output, read, write, w12, w30].every(
      (v) => Number.isSafeInteger(v) && v >= 0,
    ) ||
    read + write > input ||
    w12 + w30 !== write
  )
    return undefined;
  const suffix = model === 'gpt-6-luna' && input > 272000 ? '_long' : '';
  const units: Record<string, number> = {
    ['input' + suffix]: input - read - write,
    ['cache_read' + suffix]: read,
    ['output' + suffix]: output,
  };
  if (write) {
    units['cache_write_30m' + suffix] = w30;
    units['cache_write_12h' + suffix] = w12;
  }
  return units;
}
