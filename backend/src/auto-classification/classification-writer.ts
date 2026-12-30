import { parentPort } from 'node:worker_threads';
import { constants, openSync, closeSync, fstatSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project, logRoot } from './classification-privacy';

// Runs only inside a dedicated thread. The only disk output is projected data.
if (!parentPort) throw Error('WRITER_THREAD_REQUIRED');
const port = parentPort;
port.on('message', (batch: { meta: {at:number}; owner:string; business:string; data:string }[]) => {
  const files = new Map<string, string[]>();
  let dropped = 0;
  for (const { owner, business, data, meta } of batch) {
    try {
      const at = new Date(meta.at).toISOString();
      const line = JSON.stringify({ ...meta, at, ...project(owner, business, JSON.parse(data)) });
      const file = join(logRoot(), 'classification-private-dev', at.slice(0,10) + '.jsonl');
      if (!files.has(file)) files.set(file, []);
      files.get(file)!.push(line);
    } catch { dropped++; }
  }
  for (const [path, lines] of files) {
    try {
      const fd = openSync(path, constants.O_APPEND | constants.O_WRONLY | constants.O_CREAT |
        (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
      try {
        const info = fstatSync(fd);
        if (!info.isFile() || (process.platform !== 'win32' && (info.mode & 0o077))) throw Error('INSECURE_LOG');
        writeFileSync(fd, lines.join('\n') + '\n');
      } finally { closeSync(fd); }
    } catch { dropped += lines.length; }
  }
  port.postMessage({ count: batch.length, dropped, chars: batch.reduce((n, e) => n + e.data.length, 0) });
});
