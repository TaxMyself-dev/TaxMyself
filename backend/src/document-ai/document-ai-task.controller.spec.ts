import { EventEmitter } from 'events';
import { DocumentAiTaskController } from './document-ai-task.controller';
const id = '11111111-1111-4111-8111-111111111111';
const fixture = () => {
  const tasks: any = { verifyAuthorization: jest.fn().mockResolvedValue(true) },
    worker: any = {
      task: jest.fn().mockResolvedValue({ status: 'done' }),
      wake: jest.fn().mockResolvedValue({ status: 'completed', admitted: 0 }),
      repair: jest.fn().mockResolvedValue({ enqueued: 0 }),
    };
  const req: any = Object.assign(new EventEmitter(), {
      headers: { authorization: 'Bearer fake' },
    }),
    res: any = new EventEmitter();
  return {
    tasks,
    worker,
    req,
    res,
    c: new DocumentAiTaskController(tasks, worker),
  };
};
describe('AI task HTTP boundary (offline)', () => {
  it('fails closed before invoking a worker', async () => {
    const t = fixture();
    t.tasks.verifyAuthorization.mockResolvedValue(false);
    await expect(
      t.c.task({ id, generation: 'READY:0:0' }, t.req, t.res),
    ).rejects.toThrow('Unauthorized');
    expect(t.worker.task).not.toHaveBeenCalled();
  });
  it.each([
    { id, generation: 'READY:0:0', owner: 'untrusted' },
    { id: 1, generation: 'READY:0:0' },
    { kind: 'dispatch', owner: 'untrusted' },
    { kind: 'other' },
    { id, generation: 'IN_FLIGHT:0:0' },
    {},
  ])('rejects unsafe body %j', async (body) => {
    const t = fixture();
    await expect(t.c.task(body, t.req, t.res)).rejects.toThrow(
      'Invalid document task',
    );
    expect(t.worker.task).not.toHaveBeenCalled();
  });
  it('awaits worker and propagates disconnect without acknowledging early', async () => {
    const t = fixture();
    let done = false,
      release: () => void;
    t.worker.task.mockImplementation(async (_id, _g, signal) => {
      await new Promise<void>((r) => (release = r));
      expect(signal.aborted).toBe(true);
    });
    const work = t.c
      .task({ id, generation: 'READY:0:0' }, t.req, t.res)
      .then(() => (done = true));
    await new Promise((r) => setImmediate(r));
    expect(done).toBe(false);
    t.res.emit('close');
    expect(done).toBe(false);
    release();
    await work;
    expect(t.res.listenerCount('close')).toBe(0);
  });
  it('accepts only the data-free wake after task identity verification', async () => {
    const t = fixture();
    await t.c.task({ kind: 'dispatch' }, t.req, t.res);
    expect(t.worker.wake).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(t.worker.task).not.toHaveBeenCalled();
    t.tasks.verifyAuthorization.mockResolvedValue(false);
    await expect(t.c.task({ kind: 'dispatch' }, t.req, t.res)).rejects.toThrow(
      'Unauthorized',
    );
    expect(t.worker.wake).toHaveBeenCalledTimes(1);
  });
  it('repair uses the recovery identity selector', async () => {
    const t = fixture();
    await t.c.repair(t.req, t.res);
    expect(t.tasks.verifyAuthorization).toHaveBeenCalledWith(
      'Bearer fake',
      true,
    );
    expect(t.worker.task).not.toHaveBeenCalled();
  });
});
