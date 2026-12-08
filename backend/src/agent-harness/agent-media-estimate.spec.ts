import { AgentMediaEstimate } from './agent-media-estimate';
describe('agent media admission estimates', () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env.AGENT_QUOTA_IMAGE_TOKENS = '5000';
    process.env.AGENT_QUOTA_PDF_PAGE_TOKENS = '6000';
  });
  afterAll(() => {
    process.env = original;
  });
  it('counts images and inspected PDF pages without charging base64 as text', async () => {
    const inspect = jest.fn().mockResolvedValue({ kind: 'readable', pages: 3 }),
      estimator = new AgentMediaEstimate({ inspect } as any);
    const result = await estimator.estimate({
      model: 'm',
      input: [
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
        {
          type: 'input_file',
          file_data: 'data:application/pdf;base64,JVBERi0=',
        },
      ],
    });
    expect(result.images).toBe(4);
    expect(result.inputTokens).toBeGreaterThanOrEqual(23000);
    expect(result.inputTokens).toBeLessThan(23500);
    expect(inspect).toHaveBeenCalledTimes(1);
  });
  it('refuses an uninspectable PDF rather than inventing its page count', async () => {
    const estimator = new AgentMediaEstimate({
      inspect: async () => ({ kind: 'invalid' }),
    } as any);
    await expect(
      estimator.estimate({
        input: [
          {
            type: 'input_file',
            file_data: 'data:application/pdf;base64,JVBERi0=',
          },
        ],
      }),
    ).rejects.toThrow('INSPECTION_FAILED');
  });
});
