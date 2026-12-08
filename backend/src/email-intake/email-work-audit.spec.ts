import { promises as fs } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { EmailWorkAuditFile } from './email-work-audit';
describe('bounded independent work audit', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'email-audit-test-'));
  });
  afterEach(async () => {
    for (const name of [
      'email-work-failures.jsonl',
      'email-work-failures.previous.jsonl',
    ])
      await fs.unlink(join(dir, name)).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
      });
    await fs.rmdir(dir);
  });
  it('serializes concurrent writes and survives a fresh logger instance', async () => {
    const audit = new EmailWorkAuditFile(dir);
    await Promise.all([
      audit.write({ event: 'first' }),
      audit.write({ event: 'second' }),
    ]);
    await new EmailWorkAuditFile(dir).write({ event: 'third' });
    expect(
      (await fs.readFile(join(dir, 'email-work-failures.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l).event),
    ).toEqual(['first', 'second', 'third']);
  });
  it('keeps a bounded previous log when rotating', async () => {
    const audit = new EmailWorkAuditFile(dir, 1);
    await audit.write({ event: 'first' });
    await audit.write({ event: 'second' });
    await audit.write({ event: 'third' });
    expect(
      JSON.parse(
        await fs.readFile(join(dir, 'email-work-failures.jsonl'), 'utf8'),
      ).event,
    ).toBe('third');
    expect(
      JSON.parse(
        await fs.readFile(
          join(dir, 'email-work-failures.previous.jsonl'),
          'utf8',
        ),
      ).event,
    ).toBe('second');
  });
});
