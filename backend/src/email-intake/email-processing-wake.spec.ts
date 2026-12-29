import { EmailProcessingWake } from './email-processing-wake';
import { EmailIntakeStore } from './email-intake.store';

describe('post-commit immediate handoff (offline)', () => {
  it('notifies only after successful source commit, including a duplicate recovery', async () => {
    const wake = new EmailProcessingWake(),
      order: string[] = [];
    const handler = jest.fn(async () => {
      order.push('notify');
    });
    wake.bind(handler);
    const store = new EmailIntakeStore({} as any, wake);
    jest.spyOn(store, 'transaction').mockImplementation(async (fn) => {
      const value = await fn({} as any);
      order.push('commit');
      return value;
    });
    jest.spyOn(store as any, 'fencedRun').mockResolvedValue(undefined);
    jest.spyOn(store, 'query').mockResolvedValue({ affectedRows: 1 });
    await store.finishItem(
      { id: 'run', firebase_id: 'owner' } as any,
      'lease',
      { id: 'item' } as any,
      'IMPORTED',
      42,
    );
    expect(order).toEqual(['commit', 'notify']);
    expect(handler).toHaveBeenCalledWith(42, 'owner');
    await store.finishItem(
      { id: 'run', firebase_id: 'owner' } as any,
      'lease',
      { id: 'item' } as any,
      'DUPLICATE',
      42,
    );
    expect(handler).toHaveBeenCalledTimes(2);
    jest
      .spyOn(store, 'transaction')
      .mockRejectedValueOnce(new Error('commit failed'));
    await expect(
      store.finishItem(
        { id: 'run', firebase_id: 'owner' } as any,
        'lease',
        { id: 'item' } as any,
        'IMPORTED',
        42,
      ),
    ).rejects.toThrow('commit failed');
    expect(handler).toHaveBeenCalledTimes(2);
    await store.finishItem(
      { id: 'run', firebase_id: 'owner' } as any,
      'lease',
      { id: 'item' } as any,
      'BLOCKED',
      42,
    );
    expect(handler).toHaveBeenCalledTimes(2);
  });
  it('does not turn a committed import into an intake retry when the fast path fails', async () => {
    const wake = new EmailProcessingWake();
    wake.bind(async () => {
      throw Error('temporary failure');
    });
    await expect(wake.notify(42, 'owner')).resolves.toBeUndefined();
    wake.unbind();
    await expect(wake.notify(42, 'owner')).resolves.toBeUndefined();
  });
  it('preserves scope, due times and row leases in fast-path lookup and admission', async () => {
    const store = new EmailIntakeStore({} as any);
    jest.spyOn(store, 'enabled').mockReturnValue(true);
    const query = jest.spyOn(store, 'query').mockResolvedValue([]);
    await store.dueWork(42, 'owner');
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining('AND id=? AND firebase_id=?'),
      [42, 'owner'],
    );
    expect(query.mock.calls[0][0]).toContain('email_next_at<=UTC_TIMESTAMP(3)');
    query.mockResolvedValue({ affectedRows: 0 });
    expect(
      await store.claimWork({
        id: 42,
        firebase_id: 'owner',
        business_number: 'biz',
        email_work_state: 'READY',
      } as any),
    ).toBeNull();
    expect(query.mock.calls[1][0]).toContain('email_next_at<=UTC_TIMESTAMP(3)');
    expect(query.mock.calls[1][0]).toContain(
      'email_lease_expires_at<UTC_TIMESTAMP(3)',
    );
  });
});

it('overlaps committed imports but applies backpressure at four pending handoffs', async () => {
  const wake = new EmailProcessingWake();
  const release: Array<() => void> = [];
  wake.bind(() => new Promise<void>(resolve => release.push(resolve)));
  for (let id = 1; id <= 4; id++) await wake.notify(id, 'owner', true);
  const fifth = wake.notify(5, 'owner', true);
  expect(release).toHaveLength(4);
  release.shift()!();
  await fifth;
  expect(release).toHaveLength(4);
  for (const finish of release) finish();
});
