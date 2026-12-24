const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const logDirectory = process.argv[2];
const failures = [];
const codes = new Set();

try {
  for (const file of readdirSync(logDirectory).filter(name => name.endsWith('-debug-0.log'))) {
    const lines = readFileSync(join(logDirectory, file), 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const error = line.match(/^\d+ error code (E[A-Z0-9_]{2,30})$/);
      if (error) codes.add(error[1]);

      const fetch = line.match(/^\d+ http fetch (GET|HEAD) (https?:\/\/\S+) attempt (\d+) failed with (E[A-Z0-9_]{2,30}|[45]\d\d)\b/i);
      if (!fetch) continue;
      const [, method, address, attempt, code] = fetch;
      const url = URL.parse(address);
      if (!url) continue;
      const packageName = url.hostname === 'registry.npmjs.org'
        ? url.pathname.match(/^\/((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)\/-\//i)?.[1]
        : undefined;
      failures.push({ method, host: url.hostname, package: packageName, attempt: Number(attempt), code });
    }
  }
} catch {
  console.error('[npm-ci] Could not read npm debug logs for fetch diagnostics.');
}

console.error('[npm-ci] Production dependency install failed.', JSON.stringify({
  codes: [...codes],
  failedFetches: failures.length,
  lastFetchFailures: failures.slice(-12),
}));
