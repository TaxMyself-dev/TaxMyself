import { openAiUnits } from './ai-costs.units';
describe('cache billing quantities', () => {
  it('partitions inclusive OpenAI input, without adding reasoning twice', () => {
    expect(
      openAiUnits(
        {
          input_tokens: 100,
          output_tokens: 20,
          input_tokens_details: {
            cached_tokens: 30,
            cache_write_tokens: 40,
            cache_write_tokens_details: {
              ttl_30m_tokens: 25,
              ttl_12h_tokens: 15,
            },
          },
        },
        false,
        'gpt-6-luna',
      ),
    ).toEqual({
      input: 30,
      cache_read: 30,
      output: 20,
      cache_write_30m: 25,
      cache_write_12h: 15,
    });
  });
  it('uses long-context price keys only above the threshold', () => {
    expect(
      openAiUnits(
        { input_tokens: 272001, output_tokens: 10 },
        false,
        'gpt-6-luna',
      ),
    ).toEqual({ input_long: 272001, cache_read_long: 0, output_long: 10 });
    expect(
      openAiUnits(
        { input_tokens: 272000, output_tokens: 10 },
        false,
        'gpt-6-luna',
      ),
    ).toHaveProperty('input');
  });
  it('rejects inconsistent cache totals', () => {
    expect(
      openAiUnits({
        input_tokens: 10,
        output_tokens: 1,
        input_tokens_details: { cached_tokens: 8, cache_write_tokens: 3 },
      }),
    ).toBeUndefined();
  });
});
