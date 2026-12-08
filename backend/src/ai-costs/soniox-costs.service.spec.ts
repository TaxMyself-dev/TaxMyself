import { SonioxCostsService } from './soniox-costs.service';
describe('automatic Soniox cost synchronization', () => {
  afterEach(() => {
    delete process.env.AI_COST_SONIOX_SYNC_ENABLED;
    jest.restoreAllMocks();
  });
  it('synchronizes when cost tracking is enabled without a separate switch', async () => {
    delete process.env.AI_COST_SONIOX_SYNC_ENABLED;
    const service = new SonioxCostsService({} as any, { enabled: true } as any);
    const sync = jest
      .spyOn(service, 'sync')
      .mockResolvedValue({ matched: 1, unmatched: 0, nextCursor: null });
    await service.tick();
    expect(sync).toHaveBeenCalledTimes(1);
  });
  it('also ignores a leftover disabled switch', async () => {
    process.env.AI_COST_SONIOX_SYNC_ENABLED = 'false';
    const service = new SonioxCostsService({} as any, { enabled: true } as any);
    const sync = jest
      .spyOn(service, 'sync')
      .mockResolvedValue({ matched: 0, unmatched: 0, nextCursor: null });
    await service.tick();
    expect(sync).toHaveBeenCalledTimes(1);
  });
  it('does not synchronize when overall tracking is disabled', async () => {
    const service = new SonioxCostsService(
      {} as any,
      { enabled: false } as any,
    );
    const sync = jest.spyOn(service, 'sync');
    await service.tick();
    expect(sync).not.toHaveBeenCalled();
  });
  it('prevents overlapping runs and releases the lock after failure', async () => {
    const service = new SonioxCostsService({} as any, { enabled: true } as any);
    let reject!: (error: Error) => void;
    const pending = new Promise<never>((_resolve, rejectPromise) => {
      reject = rejectPromise;
    });
    const sync = jest
      .spyOn(service, 'sync')
      .mockReturnValueOnce(pending)
      .mockResolvedValue({ matched: 0, unmatched: 0, nextCursor: null });
    const running = service.tick();
    await service.tick();
    expect(sync).toHaveBeenCalledTimes(1);
    reject(new Error('temporary outage'));
    await running;
    await service.tick();
    expect(sync).toHaveBeenCalledTimes(2);
  });
  it('retains bounded pagination', async () => {
    const service = new SonioxCostsService({} as any, { enabled: true } as any);
    const sync = jest
      .spyOn(service, 'sync')
      .mockResolvedValue({ matched: 0, unmatched: 0, nextCursor: 'next' });
    await service.tick();
    expect(sync).toHaveBeenCalledTimes(10);
    expect(sync.mock.calls[1][0].cursor).toBe('next');
  });
});
