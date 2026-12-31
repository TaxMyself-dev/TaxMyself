import { DocumentProcessorService } from './document-processor.service';

describe('document response diagnostics (offline)', () => {
  it.each([
    ['end_turn', 'private receipt', 'INVALID_JSON'],
    ['end_turn', '', 'EMPTY_OUTPUT'],
    ['end_turn', 'null', 'INVALID_SHAPE'],
    ['max_tokens', 'private receipt', 'OUTPUT_LIMIT'],
    ['refusal', '', 'PROVIDER_REFUSAL'],
    ['stop_sequence', 'private receipt', 'EARLY_STOP'],
    ['end_turn', '{"invoices":[]}', undefined],
  ])('handles %s with %s', async (stop_reason, text, technicalCode) => {
    const processor = new DocumentProcessorService();
    const logger = { log: jest.fn(), warn: jest.fn() };
    const create = jest.fn().mockResolvedValue({ stop_reason, content: [{ type: 'text', text }] });
    Object.assign(processor, { logger, getClient: () => ({ messages: { create } }) });
    const output = await processor.extract(Buffer.from('sample'), 'image/png', [], false,
      { model: 'claude-test', maxOutputTokens: 100 });
    expect(output.invoices).toEqual(technicalCode ? null : []);
    expect(output.technicalCode).toBe(technicalCode);
    expect(output.rawResponse).toBe(text);
    expect(create).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([logger.log.mock.calls, logger.warn.mock.calls])).not.toContain('private receipt');
  });
});
