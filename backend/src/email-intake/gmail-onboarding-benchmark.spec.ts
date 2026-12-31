import { EmailWorkAuditFile } from './email-work-audit';
import { createHash } from 'node:crypto';
import { GmailReadBudget } from '../integrations/providers/gmail-initial-scan';
import { EmailProviderError } from '../integrations/providers/email-provider.error';
import { Logger } from '@nestjs/common';
import { GmailReaderService } from '../integrations/services/gmail-reader.service';
import { ComposioGmailProvider } from '../integrations/providers/composio-gmail.provider';
import { EmailIntakeRunsService } from './email-intake-runs.service';
import { EmailIntakeStorage } from './email-intake.storage';
import { EmailIntakeStore } from './email-intake.store';
import { EmailProcessingWake } from './email-processing-wake';

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
const bytes = (n: number) =>
  Buffer.from(('%PDF-synthetic-' + (n % 166)).padEnd(128, '.'));
const business = (n: number) => (n % 2 ? 'A' : 'B');

// No application bootstrap, credentials, sockets, real mail or DB. Time is virtual.
interface Timing {
  cron?: boolean;
  startup?: number;
  request?: number;
  perMessage?: number;
  spread?: boolean;
  drive?: number;
  pause?: number;
  account?: number;
}

async function simulate(size: number, partial = false, dateWindow = false, providerLimit = Infinity, timing: Timing = {}) {
  const run: any = {
    id: 'fixture',
    firebase_id: 'synthetic',
    integration_id: 1,
    business_number: 'A',
    sync_type: 'INITIAL',
    scan_state: 'READY',
    started_at: new Date(),
    query_text: dateWindow ? 'after:100 before:200' : 'has:attachment',
  };
  const account = {
    status: 'ACTIVE',
    provider: 'GOOGLE',
    connectionBackend: 'COMPOSIO',
    connectedAccountId: 'fake',
    firebaseId: run.firebase_id,
  };
  const integrations: any = {
    findOwnedByIdOrThrow: async () => account,
    findByConnectedAccountId: async () => account,
    markSyncSuccess: async () => {},
    markSyncError: async (_: number, code: string) => {
      expect(code).toBe('EMAIL_RETRY_PENDING');
    },
  };
  const messages = new Map<string, any>();
  const expected = new Map<string, string>();
  for (let i = 0; i < size; i++) {
    const id = String(i),
      n = Math.floor((i * 248) / 629);
    const hasPart = Math.floor(((i + 1) * 248) / 629) > n;
    const name = n >= 177 ? 'ignore.txt' : 'invoice.pdf';
    const part = {
      mimeType: n >= 177 ? 'text/plain' : 'application/pdf',
      filename: name,
      body: { size: 128, attachmentId: String(n) },
    };
    messages.set(id, {
      id,
      messageId: id,
      threadId: id,
      payload: {
        mimeType: 'multipart/mixed',
        body: { size: 0 },
        headers: [{ name: 'From', value: business(n) + '@example.invalid' }],
        parts: hasPart ? [part] : [],
      },
    });
    if (hasPart)
      expected.set(
        id,
        n >= 177
          ? 'FILTERED'
          : n === 176
          ? 'BLOCKED'
          : n >= 166
          ? 'DUPLICATE'
          : 'IMPORTED',
      );
  }
  // Only the order changes. Keep duplicate IDs after their originals.
  let order = [...messages.keys()];
  if (timing.spread) {
    const imports = order.filter(id => expected.get(id) === 'IMPORTED');
    const others = order.filter(id => expected.get(id) !== 'IMPORTED');
    const positions = new Set<number>();
    const segments = [[0, 110, 43], [110, 225, 49], [225, 254, 7],
      [303, 338, 9], [338, 451, 13], [451, 564, 32], [564, 629, 13]];
    for (const [start, end, count] of segments)
      for (let j = 0; j < count; j++)
        positions.add(start + Math.floor((j + 0.5) * (end - start) / count));
    order = order.map((_, i) => (positions.has(i) ? imports.shift() : others.shift())!);
    expect(new Set(order)).toEqual(new Set(messages.keys()));
  }
  const loaded = new Set<string>();
  let rereads = 0;
  const observeRead = (id: string) => {
    if (loaded.has(id)) rereads++;
    loaded.add(id);
  };
  const charges: [number, number][] = [];
  // The scanner cannot see this limit. Reject a whole request before serving
  // any part of it. Only successful requests consume provider quota.
  const refusals: number[] = [];
  let retryAt = 0;
  const charge = (units: number) => {
    const now = Date.now();
    if (Number.isFinite(providerLimit)) {
      const spent = charges.reduce((n, [at, cost]) => n + (at > now - 60000 ? cost : 0), 0);
      if (spent + units > providerLimit) {
        refusals.push(now);
        retryAt = now + 60000;
        throw new EmailProviderError('RATE_LIMIT', { httpStatus: 429, retryMs: 60000 });
      }
    }
    charges.push([now, units]);
  };
  let reads = 0,
    batches = 0,
    folders = 0,
    uploads = 0,
    pages = 0,
    hints = 0,
    probes = 0;
  const client: any = {
    assertAccount: async () => sleep(80 + (timing.account || 0)),
    fetchGmailMessageBatch: async (
      _: unknown,
      ids: string[],
      _download: unknown,
      metadata = false,
    ) => {
      charge(ids.length * (metadata ? 20 : 60));
      if (metadata) {
        probes++;
        await sleep(1100 + ids.length * 40);
        return new Map(
          ids.map((id) => {
            const message = messages.get(id);
            return [
              id,
              { ...message, payload: { headers: message.payload.headers } },
            ];
          }),
        );
      }
      batches++;
      if (!partial) ids.forEach(observeRead);
      await sleep(1100 + ids.length * 40 + (timing.request || 0));
      return new Map(
        (partial ? ids.slice(1) : ids).map((id) => [id, messages.get(id)]),
      );
    },
    execute: async (_: unknown, tool: string, args: any) => {
      charge(
        tool === 'GMAIL_FETCH_EMAILS'
          ? 5
          : tool === 'GMAIL_GET_ATTACHMENT'
          ? 20
          : 60,
      );
      if (tool === 'GMAIL_FETCH_EMAILS') {
        const pdf = args.query.endsWith(' filename:pdf');
        if (dateWindow && (pdf || args.query.endsWith(' has:attachment'))) {
          hints++;
          await sleep(300);
          return {
            messages: [...messages.values()]
              .filter(m => m.payload.parts.some((part:any) => !pdf || part.mimeType === 'application/pdf')).slice(0,args.max_results)
              .map((m) => ({ messageId: m.id })),
          };
        }
        pages++;
        await sleep(300);
        const start = Number(args.page_token || 0);
        return {
          messages: order
            .slice(start, start + args.max_results)
            .map((messageId) => ({ messageId })),
          nextPageToken: start + args.max_results < size ? String(start + args.max_results) : undefined,
        };
      }
      if (tool === 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID') {
        reads++;
        observeRead(args.message_id);
        await sleep(1000 + (timing.request || 0));
        return messages.get(args.message_id);
      }
      if (tool !== 'GMAIL_GET_ATTACHMENT') throw Error(tool);
      await sleep(500);
      return { file: { s3url: args.attachment_id } };
    },
  };
  const provider = new ComposioGmailProvider(client, integrations, {
    download: async (id: string) => {
      await sleep(300);
      return id === '176' ? Buffer.alloc(0) : bytes(Number(id));
    },
  } as any);
  const reader = new GmailReaderService(integrations, provider);
  const rows: any[] = [],
    works = new Map<string, any>(),
    times: number[] = [];
  const wake = new EmailProcessingWake();
  const free = [0, 0],
    prepared = new Set<number>();
  wake.bind(async (id) => {
    if (prepared.has(id)) return;
    const index = free[0] <= free[1] ? 0 : 1;
    free[index] = Math.max(Date.now(), free[index]) + 1800;
    await sleep(free[index] - Date.now());
    prepared.add(id);
  });
  const store: any = new EmailIntakeStore({} as any, wake);
  Object.assign(store, {
    enabled: () => true,
    leaseRun: async () => 'token',
    transaction: async (fn: any) => fn({}),
    fencedRun: async () => run,
    query: async (sql: string, args: any[]) => {
      if (sql.startsWith('SELECT * FROM email_import_runs')) return [run];
      if (sql.startsWith('UPDATE email_import_runs SET pull_state=?')) {
        expect(args.slice(0, 3)).toEqual(['RETRY', 'RATE_LIMIT', 'RETRY']);
        run.attempts = (run.attempts || 0) + 1;
        retryAt = Math.max(retryAt, Date.now() + 60000);
        return { affectedRows: 1 };
      }
      if (sql.startsWith('UPDATE email_import_items')) {
        const item = rows.find((r) => r.id === args[3]);
        Object.assign(item, { state: args[0], importId: args[1] });
        if (args[0] === 'IMPORTED') times.push(Date.now());
      } else if (sql.startsWith('INSERT IGNORE')) {
        const fields = sql
          .slice(sql.indexOf('(') + 1, sql.indexOf(')'))
          .split(',');
        const row = Object.fromEntries(fields.map((key, i) => [key, args[i]]));
        const key = JSON.stringify([
          row.firebase_id,
          row.business_number,
          row.content_hash,
        ]);
        if (!works.has(key)) works.set(key, { ...row, id: works.size + 1 });
      } else if (sql.startsWith('SELECT * FROM imported_documents'))
        return [works.get(JSON.stringify(args))];
      else if (
        !sql.startsWith('UPDATE email_import_runs SET lease_') &&
        !sql.includes('integration_finalized_at')
      )
        throw Error(sql);
      return { affectedRows: 1 };
    },
    claimWork: async () => 'claim',
    work: async (id: number) => [...works.values()].find((w) => w.id === id),
    updateWork: async (work: any, _: unknown, changes: any) =>
      Object.assign(work, changes),
    seedMessages: async (_:unknown, _t:string, ids:string[]) => {
      for (const id of ids) if (!rows.some(r=>r.id==='m'+id))
        rows.push({id:'m'+id, message_id:id,kind:'message',state:'DISCOVERED'});
    },
    savePage: async (
      _: unknown,
      _t: string,
      ids: string[],
      cursor?: string,
    ) => {
      run.scan_state = cursor ? 'PAGING' : 'DONE';
      run.page_token = cursor;
      for (const id of ids) if (!rows.some(r=>r.id==='m'+id))
        rows.push({
          id: 'm' + id,
          message_id: id,
          kind: 'message',
          state: 'DISCOVERED',
        });
    },
    items: async (_: unknown, kind: string, limit: number) =>
      rows
        .filter((r) => r.kind === kind && r.state === 'DISCOVERED')
        .slice(0, limit),
    recordParts: async (_: unknown, _t: string, item: any, parts: any[]) => {
      if (timing.perMessage) await sleep(timing.perMessage);
      item.state = 'SCANNED';
      for (const part of parts)
        rows.push({
          kind: 'part',
          id: 'p' + item.id,
          message_id: item.message_id,
          part_path: part.path,
          filename: part.filename,
          mime_type: part.mimeType,
          source_metadata_json: part.metadata,
          state: part.skip ? 'FILTERED' : 'DISCOVERED',
        });
    },
    summary: async () => ({
      messages: { DISCOVERED: rows.filter(r => r.kind === 'message' && r.state === 'DISCOVERED').length },
      attachments: {},
      pendingSources: { attachments: rows.filter(r => r.kind === 'part' && r.state === 'DISCOVERED').length },
    }),
    refreshRun: async () => ({
      pull:
        run.scan_state === 'DONE' && !rows.some((r) => r.state === 'DISCOVERED')
          ? 'COMPLETE'
          : 'RUNNING',
    }),
    retryItem: async (_run: unknown, _token: string, item: any) => {
      if (!refusals.length || Date.now() > retryAt) throw Error('unexpected retry');
      item.attempts = (item.attempts || 0) + 1;
      expect(item.attempts).toBeLessThanOrEqual(4);
      retryAt = Math.max(retryAt, Date.now() + 60000);
    },
  });
  const storage = new EmailIntakeStorage(
    store,
    {
      findOneBy: async (scope: any) => ({
        ...scope,
        driveFolderId: scope.businessNumber,
        driveInboxFolderId: 'inbox',
      }),
    } as any,
    {
      findOneBy: async (x: any) =>
        works.get(
          JSON.stringify([x.firebaseId, x.businessNumber, x.contentHash]),
        ),
    } as any,
    {
      ensureIntakeStaging: async (folder: string) => {
        folders++;
        await sleep(350);
        return folder + '-staging';
      },
      findProtectedUploads: async () => {
        await sleep(350);
        return [];
      },
      uploadProtectedFile: async () => {
        await sleep(900 + (timing.drive || 0));
        return 'file' + ++uploads;
      },
    } as any,
    {} as any,
    { inspect: async () => ({ kind: 'readable' }) } as any,
    {
      initial: async (_: string, _id: number, from: string) => ({
        initialBusiness: from[0],
      }),
    } as any,
  );
  const scanner = new EmailIntakeRunsService(
    store,
    reader,
    integrations,
    {} as any,
    storage,
  );
  // Drive one isolated step at a time, honoring the same post-lease wake
  // signal as tick() without starting unrelated database workers.
  const scheduler = scanner as unknown as { running: boolean; wakePending: boolean };
  scheduler.running = true;
  let idle = 0, steps = 0, paused = false;
  if (timing.startup) await sleep(timing.startup);
  for (let step = 0; step < 100; step++) {
    steps++;
    if (timing.pause && !paused && rows.filter(r => r.state === 'SCANNED').length >= 240) {
      await sleep(timing.pause);
      paused = true;
    }
    if (step && timing.cron && !scheduler.wakePending) {
      const wait = (10000 - Date.now() % 10000) % 10000;
      idle += wait;
      if (wait) await sleep(wait);
    }
    if (retryAt > Date.now()) await sleep(retryAt - Date.now());
    scheduler.wakePending = false;
    await scanner.step(run, Number(process.env.EMAIL_SCAN_CONCURRENCY));
    if ((await store.refreshRun()).pull === 'COMPLETE') break;
  }
  const pull = Date.now();
  while (prepared.size < works.size && Date.now() < pull + 600000)
    await sleep(100);
  expect(prepared.size).toBe(works.size);
  expect(rows.filter((r) => r.state === 'SCANNED')).toHaveLength(size);
  const parts = rows.filter((r) => r.kind === 'part');
  expect(parts).toHaveLength(expected.size);
  expect(new Set(parts.map((part) => part.message_id))).toEqual(
    new Set(expected.keys()),
  );
  expect(
    new Set(
      rows.filter((row) => row.kind === 'message').map((row) => row.message_id),
    ),
  ).toEqual(new Set(messages.keys()));
  for (const item of parts) {
    expect(item.state).toBe(expected.get(item.message_id));
    if (['IMPORTED', 'DUPLICATE'].includes(item.state))
      expect(item.importId).toBeTruthy();
    if (item.importId) {
      const n = Math.floor((Number(item.message_id) * 248) / 629),
        work = await store.work(item.importId);
      expect([
        work.firebase_id,
        work.business_number,
        work.drive_folder_id,
        work.content_hash,
      ]).toEqual([
        run.firebase_id,
        business(n),
        business(n) + '-staging',
        createHash('sha256').update(bytes(n)).digest('hex'),
      ]);
    }
  }
  expect(uploads).toBe(
    [...expected.values()].filter((s) => s === 'IMPORTED').length,
  );
  let peakMinute = 0,
    windowUnits = 0,
    left = 0;
  for (const [at, cost] of charges) {
    while (charges[left][0] <= at - 60000) windowUnits -= charges[left++][1];
    peakMinute = Math.max(peakMinute, (windowUnits += cost));
  }
  return {
    refusals,
    units: charges.reduce((n, [, cost]) => n + cost, 0),
    peakMinute,
    size,
    pull,
    preparedAt: Math.max(pull, ...free),
    steps, idle, rereads,
    windows: Array.from({ length: Math.ceil(pull / 300000) }, (_, i) =>
      times.filter(t => Math.floor(t / 300000) === i).length),
    first: times[0],
    maxGap: Math.max(...times.slice(1).map((v, i) => v - times[i])),
    pages,
    hints,
    probes,
    reads,
    batches,
    folders,
    uploads,
  };
}

it.each([
  [629, false, false, false, 4, 10000, 6000, 'learn'],
  [629, false, false, false, 4, 10000, 8000, 'learn'],
  [629, false, false, false, 4, 10000, 10000, 'learn'],
  [629, false, false, false, 4, 10000, 6000, 'fast-start'],
  [629, false, false, false, 4, 10000, 8000, 'fast-start'],
  [629, false, false, false, 4, 10000, 10000, 'fast-start'],
  [50, false, false, false, 4, 6000, undefined, 'verified'],
  [629, false, false, false, 4, 6000, undefined, 'verified'],
  [629, false, false, false, 4, 9000, undefined, 'verified'],
  [629, false, false, false, 4, 9500, undefined, 'verified'],
  [629, false, false, false, 4, 9700, undefined, 'verified'],
  [629, false, false, false, 4, 10000, undefined, 'verified'],
  [629, false, false, false, 4, 12000, undefined, 'verified'],
  [629, false, false, false, 6, 6000, undefined, 'verified'],
  [629, false, false, false, 8, 6000, undefined, 'verified'],
  [629, false, false, true, 4, 6000, undefined, 'verified'],
  [629, true, false, false, 4, 6000, undefined, 'verified'],
  [50, true, true, false, 4, 6000, undefined, 'verified'],
  [629, false, true, false, 4, 6000, undefined, 'verified'],
] as const)(
  'offline Gmail intake, %i messages, local batch %s, partial %s, date window %s, slots %i, limit %i, provider %s, policy %s',
  async (size, local, partial, dateWindow, slots, limit, providerLimit: number | undefined, policy) => {
    const env = process.env;
    process.env = {
      ...env,
      EMAIL_SCAN_CONCURRENCY: String(slots),
      GMAIL_VERIFIED_USER_UNITS_PER_MINUTE: String(limit),
      LOCAL_EMAIL_JOBS: String(local),
      COMPOSIO_ENVIRONMENT: 'dev',
    };
    jest.useFakeTimers({ now: 0 });
    // Keep synthetic events out of local audit files and avoid pending disk writes.
    jest.spyOn(EmailWorkAuditFile.prototype, 'write').mockResolvedValue(undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    try {
      let done = false;
      const budget = new GmailReadBudget(String(limit), policy);
      if (providerLimit) {
        jest.spyOn(GmailReadBudget, 'forInitialScan').mockImplementation(
          () => budget,
        );
      }
      const result = simulate(size, partial, dateWindow, providerLimit);
      void result.then(
        () => {
          done = true;
        },
        () => {
          done = true;
        },
      );
      for (let i = 0; i < 15000 && !done; i++)
        await jest.advanceTimersToNextTimerAsync();
      expect(done).toBe(true);
      const metrics = await result;
      expect(metrics.peakMinute).toBeLessThanOrEqual(limit);
      expect(metrics.batches).toBeGreaterThan(0);
      if (dateWindow) {
        expect(metrics.hints).toBe(2);
        expect(metrics.pages).toBe(Math.ceil(size/500));
        expect(metrics.probes).toBe(0);
      }
      if (partial)
        expect(metrics.reads).toBeGreaterThanOrEqual(metrics.batches);
      if (providerLimit) {
        expect(metrics.peakMinute).toBeLessThanOrEqual(providerLimit);
        expect(metrics.uploads).toBe(166);
        expect(metrics.units).toBe(41345);
        if (policy === 'learn') {
          expect(metrics.refusals.length).toBeLessThanOrEqual(1);
          expect(budget.minuteTarget).toBeLessThanOrEqual(providerLimit);
          if (providerLimit === 10000) expect(budget.minuteTarget).toBe(10000);
        }
        expect(metrics.refusals.length > 0).toBe(providerLimit < 10000);
        for (let i = 1; i < metrics.refusals.length; i++)
          expect(metrics.refusals[i] - metrics.refusals[i - 1]).toBeGreaterThanOrEqual(60000);
        if (providerLimit < 10000) expect(metrics.maxGap).toBeGreaterThanOrEqual(60000);
        if (providerLimit === 10000) expect(metrics.pull).toBeLessThanOrEqual(267528);
      } else if (size === 629) {
        expect(metrics.uploads).toBe(166);
        expect(metrics.maxGap).toBeLessThanOrEqual(6280);
        if (!dateWindow)
          expect(metrics.units).toBe(41345 + (partial ? 60 * metrics.batches : 0));
        if (limit >= 10000)
          expect(metrics.preparedAt).toBeLessThanOrEqual(267528);
        expect(metrics.first).toBeLessThanOrEqual(5780);
        expect(metrics.pull).toBeLessThan(668820);
        expect(metrics.preparedAt).toBeLessThan(668820);
        expect(metrics.folders).toBeLessThan(166);
      }
      console.info(
        'synthetic-ms',
        JSON.stringify({ slots, limit, dateWindow, providerLimit, policy, target: providerLimit ? budget.minuteTarget : undefined, ...metrics }),
      );
    } finally {
      jest.restoreAllMocks();
      jest.useRealTimers();
      process.env = env;
    }
  },
  30000,
);


const profiles: Record<string, Timing> = {
  control: {},
  cron: { cron: true },
  drive: { cron: true, drive: 3000 },
  sameOrder: { cron: true, startup: 9900, request: 500, perMessage: 501 },
  account: { cron: true, startup: 9900, request: 1001, account: 1001, spread: true },
  request: { cron: true, startup: 9900, request: 1001, spread: true },
  hold: { cron: true, startup: 9900, request: 440, perMessage: 440, spread: true, pause: 128000 },
  mixed: { cron: true, startup: 9900, request: 500, perMessage: 501, spread: true },
  item: { cron: true, startup: 9900, perMessage: 1001, spread: true },
};

it.each(Object.keys(profiles))('timing replay %s', async name => {
  const env = process.env;
  process.env = { ...env, EMAIL_SCAN_CONCURRENCY: '4', LOCAL_EMAIL_JOBS: 'false',
    COMPOSIO_ENVIRONMENT: 'dev', GMAIL_VERIFIED_USER_UNITS_PER_MINUTE: '6000' };
  jest.useFakeTimers({ now: 0 });
  jest.spyOn(EmailWorkAuditFile.prototype, 'write').mockResolvedValue(undefined);
  for (const level of ['log', 'debug', 'warn'] as const)
    jest.spyOn(Logger.prototype, level).mockImplementation(() => {});
  try {
    let done = false;
    const job = simulate(629, false, false, Infinity, profiles[name]);
    void job.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 20000 && !done; i++) await jest.advanceTimersToNextTimerAsync();
    expect(done).toBe(true);
    const m = await job;
    expect(m.uploads).toBe(166);
    expect(m.units).toBe(41345 + 60 * m.rereads);
    if (!profiles[name].pause) expect(m.rereads).toBe(0);
    if (m.batches) expect(m.peakMinute).toBeLessThanOrEqual(6000);
    // The last attachment uses its verified locator, saving the 80 ms cached-MIME check.
    if (name === 'control') expect(m.pull).toBe(m.batches ? 417143 : 668820);
    console.info('replay-ms', JSON.stringify({ name, ...m }));
  } finally {
    jest.restoreAllMocks();
    jest.useRealTimers();
    process.env = env;
  }
}, 60000);
