import { promises as fs } from 'fs';
import { join } from 'path';
/** Local fallback for already-sanitized events, independent of DB/lease availability. */
export class EmailWorkAuditFile {
  private pending: Promise<void> = Promise.resolve();
  constructor(
    readonly directory = join(process.cwd(), 'logs'),
    readonly maxBytes = 5 * 1024 * 1024,
    readonly filename = 'email-work-failures',
  ) {}
  write(record: Record<string, unknown>): Promise<void> {
    const next = this.pending.catch(() => {}).then(() => this.append(record));
    this.pending = next;
    return next;
  }
  private async append(record: Record<string, unknown>) {
    await fs.mkdir(this.directory, { recursive: true });
    const path = join(this.directory, this.filename + '.jsonl');
    const line = JSON.stringify(record) + '\n';
    let size = 0;
    try {
      size = (await fs.stat(path)).size;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (size > 0 && size + Buffer.byteLength(line) > this.maxBytes)
      await fs.rename(
        path,
        join(this.directory, this.filename + '.previous.jsonl'),
      );
    await fs.appendFile(path, line, { encoding: 'utf8', mode: 0o600 });
  }
}
const audit = new EmailWorkAuditFile();
export const writeEmailWorkAudit = (record: Record<string, unknown>) =>
  audit.write(record);
