import {
  AiCostsFxService,
  parseFxCsv,
  finalizedFxDay,
} from './ai-costs-fx.service';
const csv =
  'SERIES_CODE,BASE_CURRENCY,COUNTER_CURRENCY,UNIT_MULT,TIME_PERIOD,OBS_VALUE,COMMENTS\nRER_USD_ILS,USD,ILS,0,2026-11-20,3.326,"quoted, comment"';
describe('cost historical FX', () => {
  afterEach(() => jest.restoreAllMocks());
  it('reads the observed date and exact decimal rate, including CSV quotes', () => {
    expect(parseFxCsv(csv)).toEqual([{ date: '2026-11-20', rate: '3.326' }]);
  });
  it('rejects wrong currency, multiplication and missing schema', () => {
    for (const input of [
      csv.replace('USD,ILS', 'EUR,ILS'),
      csv.replace('ILS,0', 'ILS,2'),
      'latestRate,3.4',
    ])
      expect(() => parseFxCsv(input)).toThrow();
  });
  it('uses the last earlier published day for a weekend, never a future rate', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: true, text: async () => csv } as any);
    const db = { query: jest.fn().mockResolvedValue({}) };
    await new AiCostsFxService(db as any, {} as any).sync({
      from: '2026-11-21',
      to: '2026-11-22',
    });
    expect(db.query.mock.calls[0][1].slice(0, 3)).toEqual([
      '2026-11-21',
      '2026-11-20',
      '3.326',
    ]);
    expect(db.query.mock.calls[1][1][1]).toBe('2026-11-20');
  });
  it('does not invent rates for an empty response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: async () => csv.split('\n')[0],
    } as any);
    const db = { query: jest.fn() };
    expect(
      await new AiCostsFxService(db as any, {} as any).sync({
        from: '2026-11-21',
        to: '2026-11-21',
      }),
    ).toEqual({ processed: 0, missing: 1 });
    expect(db.query).not.toHaveBeenCalled();
  });
  it('finalizes at 22:00 Israel time and retries the previous date after midnight', () => {
    expect(finalizedFxDay(new Date('2026-11-30T19:59:00Z'))).toBe('2026-11-29');
    expect(finalizedFxDay(new Date('2026-11-30T20:00:00Z'))).toBe('2026-11-30');
    expect(finalizedFxDay(new Date('2026-11-30T22:30:00Z'))).toBe('2026-11-30');
    expect(finalizedFxDay(new Date('2026-07-01T19:00:00Z'))).toBe('2026-07-01');
  });
  it('never fixes today to an earlier rate before 22:00, even on manual sync', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-20T10:00:00Z'));
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: true, text: async () => csv } as any);
    const db = { query: jest.fn() };
    expect(
      await new AiCostsFxService(db as any, {} as any).sync({
        from: '2026-11-20',
        to: '2026-11-20',
      }),
    ).toEqual({ processed: 0, missing: 1 });
    expect(db.query).not.toHaveBeenCalled();
  });
  it('does not cache a stale rate when the provider request fails and retries successfully next time', async () => {
    const request = jest
      .spyOn(global, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: true, text: async () => csv } as any);
    const db = { query: jest.fn().mockResolvedValue({}) },
      costs = {
        enabled: true,
        reprice: jest.fn().mockResolvedValue({ nextCursor: null }),
      };
    const service = new AiCostsFxService(db as any, costs as any);
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-20T20:00:00Z'));
    await service.tick();
    expect(db.query).not.toHaveBeenCalled();
    expect(costs.reprice).not.toHaveBeenCalled();
    await service.tick();
    expect(request).toHaveBeenCalledTimes(2);
    expect(costs.reprice).toHaveBeenCalled();
  });
});
