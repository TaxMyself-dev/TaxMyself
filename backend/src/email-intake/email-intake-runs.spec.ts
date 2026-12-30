import { EmailIntakeRunsService } from './email-intake-runs.service';
import { EmailProviderError } from '../integrations/providers/email-provider.error';
import { EmailRulesChangedError } from './email-routing.policy';

it('restarts pagination on changed rules while retaining durable source identities',async()=>{
  const run:any={id:'run',firebase_id:'owner',business_number:'123',integration_id:17,query_text:'has:attachment',page_token:'old',scan_state:'PAGING'};
  const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT *')?[run]:{affectedRows:1});
  const store:any={enabled:()=>true,leaseRun:async()=> 'token',items:async()=>[],summary:async()=>({messages:{},attachments:{}}),query};
  const reader:any={durablePage:jest.fn(async()=>{throw new EmailRulesChangedError('has:attachment -from:(blocked@example.com)');})};
  const service=new EmailIntakeRunsService(store,reader,{findOwnedByIdOrThrow:async()=>({status:'ACTIVE'})} as any,{} as any,{} as any);
  await service.step(run);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("error_code='RULES_CHANGED'"),['has:attachment -from:(blocked@example.com)','run','token']);
  expect(query.mock.calls.some(([sql])=>/DELETE|TRUNCATE/.test(sql))).toBe(false);
});
function simulation() {
  const run: any = {
    id: 'run',
    firebase_id: 'owner',
    business_number: '123',
    integration_id: 17,
    query_text: 'frozen range',
    scan_state: 'READY',
    pull_state: 'RUNNING',
    started_at: new Date(),
  };
  const rows: any[] = [];
  let active = 0,
    maxActive = 0;
  const hashes = new Map();
  const store: any = {
    enabled: () => true,
    runs: async () => [run],
    leaseRun: jest.fn(async () =>
      run.lease_token ? '' : (run.lease_token = 'lease'),
    ),
    query: jest.fn(async (sql: string, args: any[]) => {
      if (sql.startsWith('SELECT * FROM email_import_runs')) return [run];
      if (sql.startsWith('UPDATE email_import_runs SET lease_token')) {
        run.lease_token = null;
        return { affectedRows: 1 };
      }
      if (
        sql.startsWith('UPDATE email_import_runs SET integration_finalized_at')
      ) {
        run.integration_finalized_at = new Date();
        return { affectedRows: 1 };
      }
      if (sql.startsWith('UPDATE email_import_runs SET pull_state=?,attempts=')) {
        run.pull_state=args[0];
        return {affectedRows:1};
      }
      throw new Error('Unexpected SQL');
    }),
    seedMessages: async (_r: any, _t: string, ids: string[]) => {
      await store.savePage(_r, _t, ids, undefined);
      run.scan_state = 'READY';
    },
    savePage: async (_r: any, _t: string, ids: string[], next: string) => {
      for (const id of ids)
        if (
          !rows.some((r) => r.message_id === id && r.part_path === '@message')
        )
          rows.push({
            id: id + '-message',
            message_id: id,
            part_path: '@message',
            state: 'DISCOVERED',
          });
      run.page_token = next;
      run.scan_state = next ? 'PAGING' : 'DONE';
    },
    canScanLinks: async () => run.scan_state === 'DONE' && !rows.some(r =>
      r.part_path !== '@link-scan' && !r.part_path.startsWith('link:') && ['DISCOVERED','RETRY'].includes(r.state)),
    items: async (_id: string, kind: string, limit = 2, lane?: string) => rows.filter(r => {
      if (!['DISCOVERED','RETRY'].includes(r.state)) return false;
      if (kind === 'message') return r.part_path === '@message';
      if (kind === 'link-scan') return r.part_path === '@link-scan';
      if (lane === 'link') return r.part_path.startsWith('link:');
      return r.part_path.startsWith('root');
    }).slice(0, limit),
    recordParts: async (_r: any, _t: string, item: any, parts: any[], enqueueLinks: boolean) => {
      for (const p of parts)
        if (
          !rows.some(
            (r) => r.message_id === item.message_id && r.part_path === p.path,
          )
        )
          rows.push({
            id: item.message_id + p.path,
            message_id: item.message_id,
            part_path: p.path,
            state: 'DISCOVERED',
            filename: p.filename,
            mime_type: p.mimeType,
          });
      if (enqueueLinks && !rows.some(row => row.part_path === '@link-scan' && row.message_id === item.message_id)) {
        rows.push({ ...item, id: item.message_id + '@link-scan', part_path: '@link-scan', state: 'DISCOVERED' });
      }
      item.state = 'SCANNED';
    },
    finishItem: async (
      _r: any,
      _t: string,
      item: any,
      state: string,
      id: number,
    ) => Object.assign(item, { state, imported_document_id: id }),
    retryItem: async (_r: any, _t: string, item: any) => (item.state = 'RETRY'),
    summary: async () => ({ messages: count(true), attachments: count(false) }),
    refreshRun: async () => {
      if (
        run.scan_state === 'DONE' &&
        !rows.some((r) => ['DISCOVERED', 'RETRY'].includes(r.state))
      )
        run.pull_state = 'COMPLETE';
      return { pull: run.pull_state };
    },
  };
  function count(message: boolean) {
    const result: any = {};
    rows
      .filter((r) => (r.part_path === '@message') === message)
      .forEach((r) => (result[r.state] = (result[r.state] || 0) + 1));
    return result;
  }
  const reader: any = {
    durablePage: jest.fn(async (_i: any, _q: string, cursor: string) => {
      const start = Number(cursor || 0);
      return {
        ids: Array.from({ length: Math.min(50, 150 - start) }, (_, i) =>
          String(start + i),
        ),
        nextPageToken: start + 50 < 150 ? String(start + 50) : undefined,
      };
    }),
    durableParts: async (_integration: unknown, _id: string, _prefetched: unknown, source: string) =>
      (source === 'links' ? [] : [0, 1]).map((i) => ({
        path: 'root.' + i,
        filename: 'part.pdf',
        mimeType: 'application/pdf',
      })),
    durableDownload: async (_i: any, id: string, path: string) =>
      Buffer.from(String((Number(id) * 2 + Number(path.slice(-1))) % 250)),
  };
  const storage: any = {
    accept: jest.fn(async (_r: any, _i: any, content: Buffer) => {
      active++;
      maxActive = Math.max(active, maxActive);
      await new Promise((resolve) => setImmediate(resolve));
      const key = content.toString(),
        duplicate = hashes.has(key);
      if (!duplicate) hashes.set(key, hashes.size + 1);
      active--;
      return { id: hashes.get(key), duplicate };
    }),
  };
  const integrations: any = {
    findOwnedByIdOrThrow: async () => ({
      firebaseId: 'owner',
      status: 'ACTIVE',
    }),
    markSyncSuccess: jest.fn(),
    markSyncError: jest.fn(),
    finishManualSync: jest.fn(),
  };
  const create = () =>
    new EmailIntakeRunsService(store, reader, integrations, {} as any, storage);
  return {
    run,
    rows,
    store,
    reader,
    storage,
    integrations,
    create,
    hashes,
    max: () => maxActive,
  };
}
describe('durable Gmail scan continuation (no providers/DB)', () => {
  it('handles 300 attachments across pages with bounded work, restart and content dedup', async () => {
    const t = simulation();
    let worker = t.create();
    let steps = 0;
    while (t.run.pull_state !== 'COMPLETE' && steps < 400) {
      await worker.step(t.run);
      if (++steps === 6) worker = t.create();
    }
    expect(t.run.pull_state).toBe('COMPLETE');
    expect(t.rows.filter((r) => r.part_path.startsWith('root'))).toHaveLength(300);
    expect(t.hashes.size).toBe(250);
    expect(t.rows.filter((r) => r.state === 'DUPLICATE')).toHaveLength(50);
    expect(t.reader.durablePage).toHaveBeenCalledTimes(3);
    expect(t.max()).toBeLessThanOrEqual(4);
    expect(t.integrations.markSyncSuccess).toHaveBeenCalledTimes(1);
  });
  it('retries a failed file from a persisted item instead of silently losing it', async () => {
    const t = simulation();
    t.storage.accept.mockRejectedValueOnce(new Error('transient'));
    let steps = 0;
    while (t.run.pull_state !== 'COMPLETE' && steps++ < 400)
      await t.create().step(t.run);
    expect(t.run.pull_state).toBe('COMPLETE');
    expect(t.hashes.size).toBe(250);
    expect(t.rows.some((r) => r.state === 'RETRY')).toBe(false);
  });
  it('continues scans without an activation switch', async () => {
    const t = simulation();
    await t.create().step(t.run);
    expect(t.store.leaseRun).toHaveBeenCalledWith('run');
    expect(t.reader.durablePage).toHaveBeenCalled();
  });
});

it('releases the scanner connection and permits the next tick after unlock failure', async () => {
  const t = simulation();
  let fail = true;
  const release = jest.fn().mockResolvedValue(undefined);
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('GET_LOCK')) return [{ acquired: 1 }];
    if (fail) {
      fail = false;
      throw new Error('connection lost');
    }
    return [];
  });
  t.store.db = {
    createQueryRunner: () => ({ connect: async () => {}, query, release }),
  };
  t.store.runs = async () => [t.run];
  const scanner = t.create();
  jest.spyOn(scanner,'step').mockResolvedValue(false);
  await expect(scanner.tick()).rejects.toThrow('connection lost');
  await scanner.tick();
  expect(release).toHaveBeenCalledTimes(2);
});
it('does not claim or call Gmail when all capacity slots are occupied', async () => {
  const t = simulation();
  t.store.db = {
    createQueryRunner: () => ({
      connect: async () => {},
      query: async () => [{ acquired: 0 }],
      release: async () => {},
    }),
  };
  t.store.runs = jest.fn().mockResolvedValue([t.run]);
  await t.create().tick();
  expect(t.store.leaseRun).not.toHaveBeenCalled();
  expect(t.reader.durablePage).not.toHaveBeenCalled();
});

it('reconciles completed pull after a crash before integration finalization without downloading files', async () => {
  const t = simulation();
  Object.assign(t.run, {
    scan_state: 'DONE',
    pull_state: 'COMPLETE',
    sync_type: 'INITIAL',
    from_date: '2026-09-01',
    to_date: '2026-09-30',
  });
  const download=jest.spyOn(t.reader, 'durableDownload');
  await t.create().step(t.run);
  expect(t.integrations.markSyncSuccess).toHaveBeenCalledWith(
    17,
    expect.objectContaining({
      lastSuccessfulSyncAt: new Date('2026-10-01T00:00:00Z'),
    }),
  );
  expect(t.run.integration_finalized_at).toBeInstanceOf(Date);
  expect(t.reader.durablePage).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it('reports persisted status without starting work or requiring an activation switch',async()=>{
 const t=simulation();t.store.query.mockResolvedValue([{pull_state:'RUNNING',processing_state:'RUNNING'}]);const status=await t.create().status('owner');expect(status[0].processing_state).toBe('RUNNING');expect(status[0]).not.toHaveProperty('processingPaused');expect(t.reader.durablePage).not.toHaveBeenCalled();expect(t.storage.accept).not.toHaveBeenCalled();
});

describe('Successful manual pulls supersede old account errors',()=>{
 it('clears an older account error only after a manual pull is complete',async()=>{
  const t=simulation();t.integrations.finishManualSync=jest.fn();t.run.sync_type='MANUAL';
  t.store.refreshRun=async()=>({pull:'RUNNING'});await t.create().step(t.run);
  expect(t.integrations.finishManualSync).not.toHaveBeenCalled();
  t.store.refreshRun=async()=>({pull:'COMPLETE'});await t.create().step(t.run);
  expect(t.integrations.finishManualSync).toHaveBeenCalledWith(t.run.integration_id,false,undefined,t.run.started_at);
  expect(t.integrations.markSyncSuccess).not.toHaveBeenCalled();
 });
});

it('drains 35 messages and their attachments in one scanner wake-up without timed gaps',async()=>{
 const t=simulation();const saved=process.env.EMAIL_DEV_EXCLUSIVE_SCANNER;delete process.env.EMAIL_DEV_EXCLUSIVE_SCANNER;
 const runner={connect:jest.fn(),release:jest.fn(),query:jest.fn(async(sql:string)=>sql.includes('GET_LOCK')?[{acquired:1}]:[])};
 t.store.db={createQueryRunner:()=>runner};
 t.store.runs=async()=>t.run.pull_state==='COMPLETE'?[]:[t.run];
 t.reader.durablePage.mockResolvedValue({ids:Array.from({length:35},(_,i)=>String(i))});
 try{
  await t.create().tick();
  expect(t.run.pull_state).toBe('COMPLETE');
  expect(t.rows.filter(r=>r.part_path==='@message'&&r.state==='SCANNED')).toHaveLength(35);
  expect(t.storage.accept).toHaveBeenCalledTimes(70);expect(t.hashes.size).toBe(70);
  expect(t.max()).toBeLessThanOrEqual(4);expect(t.reader.durablePage).toHaveBeenCalledTimes(1);
  expect(t.integrations.markSyncSuccess).toHaveBeenCalledTimes(1);
 }finally{if(saved===undefined)delete process.env.EMAIL_DEV_EXCLUSIVE_SCANNER;else process.env.EMAIL_DEV_EXCLUSIVE_SCANNER=saved;}
});

it('reports no immediate progress when only future item retries remain',async()=>{
 const t=simulation();t.run.scan_state='DONE';t.store.items=async()=>[];
 t.store.summary=async()=>({messages:{SCANNED:1},attachments:{RETRY:1}});
 t.store.refreshRun=async()=>({pull:'RUNNING'});
 const metadata=jest.spyOn(t.reader,'durableParts'),download=jest.spyOn(t.reader,'durableDownload');
 expect(await t.create().step(t.run)).toBe(false);
 expect(metadata).not.toHaveBeenCalled();expect(download).not.toHaveBeenCalled();expect(t.reader.durablePage).not.toHaveBeenCalled();
 expect(t.run.lease_token).toBeNull();
});
it('reports no progress without a run lease and performs no source reads',async()=>{
 const t=simulation();t.store.leaseRun=async()=>null;
 expect(await t.create().step(t.run)).toBe(false);expect(t.reader.durablePage).not.toHaveBeenCalled();expect(t.storage.accept).not.toHaveBeenCalled();
});

it('serializes pagination with two metadata slots and retains each source once at cap eight',async()=>{
 const previous=process.env.EMAIL_SCAN_CONCURRENCY;process.env.EMAIL_SCAN_CONCURRENCY='8';
 try{const t=simulation(),original=t.reader.durablePage.getMockImplementation();let listing=0,maxListing=0,metadata=0,maxMetadata=0;
 t.reader.durablePage.mockImplementation(async(...args)=>{listing++;maxListing=Math.max(maxListing,listing);await new Promise(resolve=>setImmediate(resolve));try{return await original(...args);}finally{listing--;}});
 const parts=t.reader.durableParts;t.reader.durableParts=async(...args)=>{metadata++;maxMetadata=Math.max(maxMetadata,metadata);await new Promise(resolve=>setImmediate(resolve));try{return await parts(...args);}finally{metadata--;}};
 const worker=t.create();for(let i=0;i<100&&t.run.pull_state!=='COMPLETE';i++)await worker.step(t.run);
 expect(t.run.pull_state).toBe('COMPLETE');expect(t.reader.durablePage).toHaveBeenCalledTimes(3);expect(maxListing).toBe(1);expect(maxMetadata).toBe(2);expect(t.rows.filter(r=>r.part_path.startsWith('root'))).toHaveLength(300);expect(t.hashes.size).toBe(250);
 }finally{if(previous===undefined)delete process.env.EMAIL_SCAN_CONCURRENCY;else process.env.EMAIL_SCAN_CONCURRENCY=previous;}
});

it('shares each Gmail batch but authorizes two messages concurrently, including partial responses', async () => {
  const t = simulation();
  t.run.sync_type = 'INITIAL';
  t.integrations.findOwnedByIdOrThrow = async () => ({ status: 'ACTIVE', provider: 'GOOGLE' });
  const ids = Array.from({ length: 12 }, (_, i) => String(i));
  t.reader.durablePage.mockResolvedValue({ ids });
  const batches: string[] = [], reads: string[] = [];
  let active = 0, peak = 0;
  t.reader.durableMessageBatch = async (_: unknown, group: string[]) => {
    batches.push(...group);
    await new Promise(resolve => setImmediate(resolve));
    return new Map(group.slice(batches.length === group.length ? 1 : 0).map(id => [id, {}]));
  };
  t.reader.durableParts = async (_: unknown, id: string) => {
    reads.push(id);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return [];
  };
  await t.create().step(t.run, 4);
  expect(peak).toBe(2);
  expect(batches.sort()).toEqual([...ids].sort());
  expect(reads.sort()).toEqual([...ids].sort());
  expect(t.run.pull_state).toBe('COMPLETE');
});

it('wakes a busy initial Gmail scan only after releasing its lease and capacity', async () => {
  const t = simulation();
  t.run.sync_type = 'INITIAL';
  t.integrations.findOwnedByIdOrThrow = async () => ({ status: 'ACTIVE', provider: 'GOOGLE' });
  const release = jest.fn();
  t.store.db = { createQueryRunner: () => ({
    connect: async () => ({}), query: async () => [{ acquired: 1 }], release,
  }) };
  const scanner = t.create();
  const wake = jest.spyOn(scanner, 'requestWake').mockImplementation(() => {
    expect(t.run.lease_token).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
  });
  const start = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  try {
    t.reader.durablePage.mockImplementation(async () => {
      clock.mockReturnValue(start + 31000);
      return { ids: ['a', 'b'], nextPageToken: 'next' };
    });
    await scanner.tick();
    expect(wake).toHaveBeenCalledTimes(1);
  } finally { clock.mockRestore(); }
});

it('fetches the next Gmail group while its sibling still authorizes cached messages', async () => {
  const t = simulation();
  t.run.sync_type = 'INITIAL';
  t.integrations.findOwnedByIdOrThrow = async () => ({ status: 'ACTIVE', provider: 'GOOGLE' });
  const ids = Array.from({ length: 8 }, (_, i) => String(i));
  t.reader.durablePage.mockResolvedValue({ ids });
  const batches: string[][] = [], reads: string[] = [];
  let readsAtSecond = -1;
  const start = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  try {
    t.reader.durableMessageBatch = async (_: unknown, group: string[]) => {
      batches.push(group);
      if (batches.length === 2) readsAtSecond = reads.length;
      clock.mockReturnValue(start + 3000 * batches.length);
      await new Promise(resolve => setImmediate(resolve));
      return new Map(group.map(id => [id, {}]));
    };
    t.reader.durableParts = async (_: unknown, id: string) => {
      reads.push(id);
      await new Promise(resolve => setImmediate(resolve));
      return [];
    };
    await t.create().step(t.run, 4);
    expect(batches).toHaveLength(2);
    expect(readsAtSecond).toBeLessThan(batches[0].length);
    expect(batches.flat()).toEqual(ids);
    expect(reads.sort()).toEqual(ids);
    expect(t.run.pull_state).toBe('COMPLETE');
  } finally { clock.mockRestore(); }
});

function prioritySimulation() {
  const t = simulation();
  t.run.sync_type = 'INITIAL';
  t.run.query_text = 'after:1 before:2';
  t.integrations.findOwnedByIdOrThrow = async () => ({status:'ACTIVE',provider:'GOOGLE'});
  t.reader.initialAttachmentBatch = jest.fn(async (_:unknown, group:string[]) =>
    new Map([[group[0],[]]]));
  t.reader.durableMessageBatch = async (_: unknown, group: string[]) => new Map(group.map(id => [id, {}]));
  return t;
}

it('prioritizes PDF and attachment IDs without advancing or replacing the full cursor, using idle file capacity', async () => {
  const t = prioritySimulation();
  // Cross the 100-item lease admission cap so the next lease can
  // redistribute slots based on the absence of an attachment backlog.
  t.reader.initialAttachmentBatch.mockImplementation(async (_:unknown, group:string[]) =>
    new Map(group.map(id=>[id,[]])));
  const normal = Array.from({length:118},(_,i)=>String(i));
  t.reader.durablePage.mockResolvedValueOnce({ids:['pdf'],nextPageToken:'ignore1'})
    .mockResolvedValueOnce({ids:['file','pdf'],nextPageToken:'ignore2'})
    .mockResolvedValueOnce({ids:[...normal,'pdf'],nextPageToken:'normal'})
    .mockResolvedValueOnce({ids:['file','inline']});
  const seen:string[] = [];
  let peak=0, active=0;
  // Count the common operation for both fresh groups and individual reads.
  t.reader.durableParts = jest.fn(async () => []);
  const record=t.store.recordParts;
  t.store.recordParts=async (...args:any[])=>{
    seen.push(args[2].message_id);
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    return record(...args);
  };
  const worker=t.create();
  for(let i=0;i<5 && t.run.pull_state!=='COMPLETE';i++) await worker.step(t.run,4);
  expect(t.run.pull_state).toBe('COMPLETE');
  expect(t.reader.durablePage.mock.calls.map((args:any[])=>args.slice(1))).toEqual([
    ['after:1 before:2 filename:pdf',undefined], ['after:1 before:2 has:attachment',undefined],
    ['after:1 before:2',undefined], ['after:1 before:2','normal'],
  ]);
  expect(t.reader.initialAttachmentBatch).toHaveBeenCalled();
  expect(seen.slice(0,2)).toEqual(['pdf','file']);
  expect(seen.sort()).toEqual([...normal,'pdf','file','inline'].sort());
  expect(peak).toBe(3);
});

it('keeps full coverage on unsupported priority search, and never falls through on access failure', async () => {
  for (const category of ['CONTRACT','ACCESS','AUTH','RATE_LIMIT'] as const) {
    const t=prioritySimulation();
    t.reader.durablePage.mockRejectedValueOnce(new EmailProviderError(category)).mockResolvedValue({ids:['1']});
    await t.create().step(t.run,4);
    expect(t.reader.durablePage).toHaveBeenCalledTimes(category==='CONTRACT'?2:1);
    expect(t.rows.some(r=>r.message_id==='1')).toBe(category==='CONTRACT');
    expect(t.run.pull_state).toBe(category==='CONTRACT'?'COMPLETE':category==='RATE_LIMIT'?'RETRY':'PARTIAL');
  }
});

it('lends a reader to an old file backlog without duplicate work or exceeding the slot cap', async () => {
  const t=prioritySimulation();
  t.reader.durablePage.mockResolvedValueOnce({ids:['first','second']}).mockResolvedValue({ids:[]});
  t.reader.initialAttachmentBatch.mockImplementation(async (_:unknown, group:string[]) =>
    new Map(group.map(id=>[id,Array.from({length:24},(_,i)=>({
      path:'root.'+i,filename:'test.pdf',mimeType:'application/pdf',
    }))])));
  t.reader.durableParts=jest.fn();
  let active=0,peak=0;
  t.reader.durableDownload=jest.fn(async (_:unknown,id:string,path:string)=>{
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    return Buffer.from(id+path);
  });
  const worker=t.create();
  await worker.step(t.run,4);
  expect(t.run.pull_state).toBe('COMPLETE');
  expect(t.reader.durableDownload).toHaveBeenCalledTimes(48);
  expect(t.reader.durableParts).not.toHaveBeenCalled();
  expect(t.hashes.size).toBe(48);
  expect(peak).toBeGreaterThan(2);
  expect(peak).toBeLessThanOrEqual(4);
});

it('falls back individually only for missing replies from an initial attachment group',async()=>{
  const t=prioritySimulation();
  t.reader.durablePage.mockResolvedValueOnce({ids:['a','b','c']}).mockResolvedValue({ids:[]});
  t.reader.durableParts=jest.fn(async()=>[]);
  await t.create().step(t.run,4);
  expect(t.run.pull_state).toBe('COMPLETE');
  expect(t.reader.durableParts.mock.calls.map(call=>call[1]).sort()).toEqual(['b','c']);
  expect(t.rows.filter(row=>row.state==='SCANNED')).toHaveLength(3);
});

it('uses the full page behind priority hits when downloads are busy, then finishes both ends once',async()=>{
  const t=prioritySimulation();
  const worker=t.create();
  const {InitialGmailReads}=await import('../integrations/providers/gmail-initial-scan');
  const reads=new InitialGmailReads(t.run.id);
  reads.priorityPages=1;
  (worker as any).gmailReads.set(t.run.id,reads);
  await t.store.seedMessages(t.run,'lease',['early']);
  for(let i=0;i<15;i++) t.rows.push({
    id:'p'+i,message_id:String(i),state:'DISCOVERED',part_path:'root.0',mime_type:'application/pdf',
  });
  t.reader.durablePage.mockResolvedValueOnce({ids:['early','file'],nextPageToken:'ignore'})
    .mockResolvedValueOnce({ids:['early','file','ordinary'],nextPageToken:'next'})
    .mockResolvedValueOnce({ids:['ordinary','rest']});
  const get=t.store.items;
  t.store.items=async (...args:any[])=>{
    const found=await get(...args);
    return args[4] ? found.reverse() : found;
  };
  t.reader.initialAttachmentBatch.mockImplementation(async (_:unknown,ids:string[])=>new Map(ids.map(id=>[id,[]])));
  t.reader.durableParts=async()=>[];
  await worker.step(t.run,4);
  expect(t.reader.initialAttachmentBatch.mock.calls[0][1][0]).toBe('ordinary');
  expect(t.reader.durablePage.mock.calls.map(args=>args[2])).toEqual([undefined,undefined,'next']);
  expect(t.rows.filter(r=>r.state==='SCANNED')).toHaveLength(4);
  expect(t.hashes.size).toBe(15);
  expect(t.run.pull_state).toBe('COMPLETE');
});
