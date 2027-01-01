import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminGuard } from '../guards/admin.guard';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { EmailPipelineService } from './email-pipeline.service';
import { EmailPipelineStore } from './email-pipeline.store';
import { EmailPipelineController } from './email-pipeline.controller';
import { EMAIL_STAGES, pipelineOptions, pipelinePool, progressiveStageSlots, selectedSource, safePipelineError, validatePipelineDates } from './email-pipeline.policy';
import { pipelineTrace, pipelineTimed } from './email-pipeline.telemetry';
import * as capacity from '../document-ai/document-ai.capacity';
import { DocumentAiStore } from '../document-ai/document-ai.store';
import { EmailIntakeStorage } from './email-intake.storage';
import { EmailIntakeStore } from './email-intake.store';

function fixture(stage = 0) {
  const query = jest.fn().mockResolvedValue([]);
  const store: any = { query, downloadTransaction: jest.fn(async (_run, write) => write({})), recordBatch: jest.fn().mockResolvedValue(undefined), db: { transaction: (fn: any) => fn({}) }, fence: jest.fn().mockResolvedValue(undefined), event: jest.fn().mockResolvedValue(undefined), measured: jest.fn((_r,_s,fn) => fn()), requireAvailable: jest.fn().mockResolvedValue(undefined) };
  const reader: any = { durablePage: jest.fn().mockResolvedValue({ ids: ['m1','m2'] }), durableParts: jest.fn().mockResolvedValue([]), durableDownload: jest.fn().mockResolvedValue(Buffer.from('file')), assertLinkedSource: jest.fn().mockResolvedValue('https://example.org/file') };
  const integrations: any = { requireEmailDocumentSearchAuthorization: jest.fn(), findOwnedByIdOrThrow: jest.fn().mockResolvedValue({ status:'ACTIVE', connectionBackend:'COMPOSIO' }) };
  const routing: any = { initial: jest.fn().mockResolvedValue({ initialBusiness:'b' }), assertImportedAllowed:jest.fn() };
  const storage: any = { accept: jest.fn().mockResolvedValue({id:42,duplicate:false}) };
  const intake: any = { query: jest.fn().mockResolvedValue([{id:'run'}]) };
  const ai: any = { enqueue:jest.fn(),dispatch:jest.fn() };
  const pdf: any = { inspect: jest.fn().mockResolvedValue({kind:'readable',pages:1}) };
  const links: any = { download:jest.fn().mockResolvedValue({bytes:Buffer.from('pdf')}) };
  const service = new EmailPipelineService(store,reader,integrations,routing,storage,intake,ai,pdf,links);
  const run: any = { id:'run',owner:'owner',integration_id:1,business:'b',query_text:'after:2026/10/01',stage_index:stage,lease_token:'lease',options_json:{stopAfter:EMAIL_STAGES[stage],sources:'attachments',concurrency:2} };
  return {service,store,reader,integrations,routing,storage,intake,ai,pdf,links,run,query};
}
describe('staged email boundaries (offline)',()=>{
  // The pipeline accepts only the current Jerusalem calendar year.
  const yearStart = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'Asia/Jerusalem' })
    .format(new Date()) + '-01-01';
  it('never resets a previous trial implicitly when starting another',async()=>{
    const f=fixture();f.query.mockImplementation(async sql=>sql.includes("state<>'RESET'")?[{id:'previous'}]:[]);
    await expect(f.service.start('owner',1,{fromDate:yearStart,toDate:yearStart,options:{stopAfter:'READ',sources:'attachments',concurrency:2}})).rejects.toThrow('RESET_PREVIOUS_TEST_REQUIRED');
    expect(f.query.mock.calls.some(([sql])=>/^(INSERT|UPDATE|DELETE)/.test(sql))).toBe(false);
    expect(f.reader.durablePage).not.toHaveBeenCalled();
  });
  it('creates a fresh trial with exactly the manually selected boundary',async()=>{
    const f=fixture();const options={stopAfter:'READ',sources:'attachments',concurrency:2};
    const result=await f.service.start('owner',1,{fromDate:yearStart,toDate:yearStart,options});
    expect(result.id).not.toBe('run');const insert=f.query.mock.calls.find(([sql])=>sql.startsWith('INSERT INTO email_pipeline_runs'))!;
    expect(JSON.parse(insert[1][5])).toEqual(options);expect(insert[0]).not.toContain('stage_index');
    expect(f.query.mock.calls.some(([sql])=>sql.startsWith('DELETE'))).toBe(false);
  });
  it.each(EMAIL_STAGES)('accepts the explicit %s boundary',stopAfter=>expect(pipelineOptions({stopAfter,sources:'attachments',concurrency:2}).stopAfter).toBe(stopAfter));
  it.each([null,{}, {stopAfter:'UNKNOWN',sources:'both',concurrency:2},{stopAfter:'READ',sources:'both',concurrency:0},{stopAfter:'READ',sources:'both',concurrency:5},{stopAfter:'READ',sources:'both',concurrency:2,apiKey:'secret'}])('rejects invalid or extra settings %p',value=>expect(()=>pipelineOptions(value)).toThrow());
  it('does not select linked sources for attachments-only',()=>expect(selectedSource(pipelineOptions({stopAfter:'COMPLETE',sources:'attachments',concurrency:2}),'link:abc')).toBe(false));
  it.each([['2026-02-30','2026-03-01'],['2025-12-31','2026-01-01'],['2026-12-11','2026-12-12'],['2026-11-10','2026-10-01']])('rejects invalid dates %s..%s',(from,to)=>expect(()=>validatePipelineDates(from,to,'2026-12-10')).toThrow());
  it('retains only safe error codes and original driver cause',()=>{expect(safePipelineError({message:'secret SQL and token',cause:{code:'ER_LOCK_WAIT_TIMEOUT',sql:'secret'}})).toEqual({code:'ER_LOCK_WAIT_TIMEOUT',causeCode:'ER_LOCK_WAIT_TIMEOUT'});expect(safePipelineError(new Error('MAILBOX_INACTIVE')).code).toBe('MAILBOX_INACTIVE');});
  it('caps concurrency and drains admitted operations before rejecting',async()=>{
    let active=0,peak=0,finished=false;
    await expect(pipelinePool([1,2],2,async n=>{active++;peak=Math.max(peak,active);if(n===1){active--;throw Error('failure');}await new Promise(r=>setTimeout(r,10));finished=true;active--;})).rejects.toThrow('failure');
    expect(finished).toBe(true);expect(peak).toBeLessThanOrEqual(2);
  });
  it('LIST only reads IDs and pauses; no message reads, downloads, storage or AI',async()=>{
    const f=fixture();await f.service.step(f.run);
    expect(f.reader.durablePage).toHaveBeenCalledTimes(1);
    const inserts = f.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT IGNORE'));
    expect(inserts).toHaveLength(1);
    expect(inserts[0][1]).toEqual([expect.any(String),'run','m1',expect.any(String),'run','m2']);
    expect(f.reader.durableParts).not.toHaveBeenCalled();expect(f.reader.durableDownload).not.toHaveBeenCalled();expect(f.storage.accept).not.toHaveBeenCalled();expect(f.ai.enqueue).not.toHaveBeenCalled();
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET stage_index=?'),[1,'PAUSED','run','lease']);
  });
  it('fetches the next page during the prior save and advances only after both pages are saved', async () => {
    const f = fixture();
    f.reader.durablePage.mockResolvedValueOnce({ ids: ['first'], nextPageToken: 'next' })
      .mockResolvedValueOnce({ ids: ['second'] });
    let releaseSave!: () => void;
    const saveGate = new Promise<void>(resolve => { releaseSave = resolve; });
    const writes: string[] = [];
    f.query.mockImplementation(async (sql, params) => {
      if (sql.startsWith('INSERT IGNORE')) {
        if (params[2] === 'first') await saveGate;
        writes.push(params[2]);
      }
      return [];
    });
    const running = f.service.step(f.run);
    await new Promise<void>(resolve => setImmediate(resolve));
    try {
      expect(f.reader.durablePage).toHaveBeenNthCalledWith(2, expect.anything(), f.run.query_text, 'next');
      expect(writes).toEqual([]);
      expect(f.query.mock.calls.some(([sql]) => sql.includes('SET stage_index=?'))).toBe(false);
    } finally { releaseSave(); await running; }
    expect(writes).toEqual(['first', 'second']);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET stage_index=?'), [1, 'PAUSED', 'run', 'lease']);
  });

  it('discards a fetched-ahead page if saving its predecessor fails and resumes from the committed cursor', async () => {
    const f = fixture();
    f.run.cursor = 'saved-cursor';
    f.reader.durablePage.mockImplementation(async (_integration, _query, cursor) => {
      if (cursor === 'saved-cursor') return { ids: ['first'], nextPageToken: 'next' };
      if (cursor === 'next') return { ids: ['second'] };
      throw Error('unexpected cursor');
    });
    let checkpoint = { cursor: 'saved-cursor', ids: [] as string[] };
    let failSave = true;
    f.store.db.transaction = async (operation) => {
      const draft = { cursor: checkpoint.cursor, ids: [...checkpoint.ids] };
      await operation(draft);
      checkpoint = draft;
    };
    f.query.mockImplementation(async (sql, params, draft) => {
      if (sql.startsWith('INSERT IGNORE')) draft.ids.push(params[2]);
      if (sql.includes('SET `cursor`=?')) {
        if (failSave) throw Error('save failed');
        draft.cursor = params[0];
      }
      return [];
    });
    await expect(f.service.step(f.run)).rejects.toThrow('save failed');
    expect(f.reader.durablePage.mock.calls.map(call => call[2])).toEqual(['saved-cursor', 'next']);
    expect(checkpoint).toEqual({ cursor: 'saved-cursor', ids: [] });
    expect(f.query.mock.calls.some(([sql]) => sql.includes('SET stage_index=?'))).toBe(false);

    failSave = false;
    f.run.cursor = checkpoint.cursor;
    await f.service.step(f.run);
    expect(f.reader.durablePage.mock.calls.map(call => call[2])).toEqual(['saved-cursor', 'next', 'saved-cursor', 'next']);
    expect(checkpoint.ids).toEqual(['first', 'second']);
  });

  it('ends the burst on its page limit and keeps the next cursor for the following tick', async () => {
    const f = fixture();
    f.reader.durablePage.mockImplementation(async (_integration, _query, cursor) => {
      const page = Number(cursor || '0');
      return { ids: [String(page)], nextPageToken: String(page + 1) };
    });
    await f.service.step(f.run);
    expect(f.reader.durablePage).toHaveBeenCalledTimes(20);
    const cursors = f.query.mock.calls.filter(([sql]) => sql.includes('SET `cursor`=?'));
    expect(cursors.at(-1)?.[1][0]).toBe('20');
    expect(f.query.mock.calls.some(([sql]) => sql.includes('SET stage_index=?'))).toBe(false);
  });
  it('rejects a repeated provider cursor instead of looping',async()=>{const f=fixture();f.run.cursor='same';f.reader.durablePage.mockResolvedValue({ids:[],nextPageToken:'same'});await expect(f.service.step(f.run)).rejects.toThrow('REPEATED_PAGE_CURSOR');});
  it('reads successive batches in one step and only discovers attachment metadata', async () => {
    const f = fixture(1);
    const batches = [[{id:'first',message_id:'a'}],[{id:'second',message_id:'b'}],[]];
    f.query.mockImplementation(async sql => sql.startsWith('SELECT id,message_id') ? batches.shift() : []);
    f.reader.durableParts.mockResolvedValue([{path:'root.1',filename:'x.pdf',mimeType:'application/pdf'}]);
    await f.service.step(f.run);
    expect(f.reader.durableParts.mock.calls.map(call => call[1])).toEqual(['a','b']);
    expect(f.reader.durableDownload).not.toHaveBeenCalled();
    expect(f.links.download).not.toHaveBeenCalled();
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET stage_index=?'),[2,'PAUSED','run','lease']);
  });
  it('yields after four READ batches and leaves the stage active for the next tick', async () => {
    const f = fixture(1);
    let batch = 0;
    f.query.mockImplementation(async sql => sql.startsWith('SELECT id,message_id')
      ? [{id:String(++batch),message_id:String(batch)}] : []);
    await f.service.step(f.run);
    expect(f.reader.durableParts).toHaveBeenCalledTimes(4);
    expect(f.query.mock.calls.some(([sql])=>sql.includes('SET stage_index=?'))).toBe(false);
  });
  it('uses full batch hits and reads only missing messages individually at concurrency four', async () => {
    const f = fixture(1);
    const old = process.env.LOCAL_EMAIL_JOBS;
    const oldSize = process.env.EMAIL_READ_BATCH_SIZE;
    process.env.LOCAL_EMAIL_JOBS = 'true';
    process.env.EMAIL_READ_BATCH_SIZE = '4';
    f.run.options_json.concurrency = 4;
    const ids = ['a', 'b', 'c', 'd'];
    f.query.mockImplementation(async sql => sql.startsWith('SELECT id,message_id') && ids.length ? ids.splice(0).map(id=>({id,message_id:id})) : []);
    const hit = {id:'a',payload:{}};
    f.reader.durableMessageBatch = jest.fn().mockResolvedValue(new Map([['a',hit]]));
    try { await f.service.step(f.run); }
    finally {
      if (old === undefined) delete process.env.LOCAL_EMAIL_JOBS; else process.env.LOCAL_EMAIL_JOBS = old;
      if (oldSize === undefined) delete process.env.EMAIL_READ_BATCH_SIZE; else process.env.EMAIL_READ_BATCH_SIZE = oldSize;
    }
    expect(f.reader.durableMessageBatch).toHaveBeenCalledWith(expect.anything(), ['a','b','c','d']);
    expect(f.reader.durableParts).toHaveBeenCalledWith(expect.anything(),'a',hit);
    for (const id of ['b','c','d']) expect(f.reader.durableParts).toHaveBeenCalledWith(expect.anything(),id);
  });

  it('stores each READ batch together rather than writing a trace event during a request', async () => {
    const f = fixture(1);
    f.query.mockResolvedValueOnce([{id:'first',message_id:'a'},{id:'second',message_id:'b'}]);
    await f.service.step(f.run);
    expect(f.store.recordBatch).toHaveBeenCalledTimes(1);
    expect(f.store.recordBatch).toHaveBeenCalledWith(f.run,'READ',expect.arrayContaining([
      expect.objectContaining({outcome:'WAIT_FINISHED',input:expect.objectContaining({itemId:'first'}),at:expect.any(Date)}),
      expect.objectContaining({outcome:'WAIT_FINISHED',input:expect.objectContaining({itemId:'second'}),at:expect.any(Date)}),
    ]));
  });
  it('rolls back a grouped READ save and rereads every unsaved message', async () => {
    const f = fixture(1);
    const rows = [{id:'first',message_id:'a'}, {id:'second',message_id:'b'}];
    const committed = { artifacts: [] as string[], read: [] as string[] };
    let failWrite = true;
    f.store.db.transaction = async operation => {
      const pending = { artifacts: [...committed.artifacts], read: [...committed.read] };
      await operation(pending);
      Object.assign(committed, pending);
    };
    f.reader.durableParts.mockResolvedValue([{path:'root.1',filename:'file.pdf',mimeType:'application/pdf'}]);
    f.query.mockImplementation(async (sql, params, manager) => {
      if (sql.startsWith('SELECT id,message_id')) return rows.filter(row => !committed.read.includes(row.id));
      if (sql.startsWith('INSERT IGNORE INTO email_pipeline_artifacts')) manager.artifacts.push(params[2], params[10]);
      if (sql.includes("AND state='DISCOVERED' AND id IN")) {
        manager.read.push(...params.slice(2));
        if (failWrite) throw Error('write failed');
      }
      return [];
    });
    await expect(f.service.step(f.run)).rejects.toThrow('write failed');
    expect(committed).toEqual({artifacts:[],read:[]});
    expect(f.query.mock.calls.some(([sql]) => sql.includes('SET stage_index=?'))).toBe(false);
    failWrite = false;
    await f.service.step(f.run);
    expect(committed.artifacts.sort()).toEqual(['a','b']);
    expect(committed.read.sort()).toEqual(['first','second']);
    expect(f.reader.durableParts.mock.calls.map(call => call[1]).sort()).toEqual(['a','a','b','b']);
    expect(f.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT IGNORE INTO email_pipeline_artifacts'))).toHaveLength(2);
  });
  it('marks only complete combined Gmail reads in the same transaction as their sources', async () => {
    const f = fixture(1);
    f.integrations.findOwnedByIdOrThrow.mockResolvedValue({status:'ACTIVE',provider:'GOOGLE'});
    f.run.options_json = {...f.run.options_json,progressive:true,stopAfter:'COMPLETE',sources:'both'};
    f.query.mockResolvedValueOnce(['both','empty','malformed','failed'].map(id=>({id,message_id:id})));
    f.reader.durableParts.mockImplementation(async (_,id,_prefetched,source,retry)=>{
      if (id==='failed') throw Error('provider failure');
      if (id==='malformed') retry();
      if (id==='empty') return [];
      return [{path:'root.0'},...(id==='both'?[{path:'link:test'}]:[])];
    });
    await f.service.step(f.run);
    expect(f.reader.durableParts).toHaveBeenCalledTimes(4);
    expect(f.reader.durableParts.mock.calls.every(call=>call[3]==='both')).toBe(true);
    const insert=f.query.mock.calls.find(([sql])=>sql.startsWith('INSERT IGNORE'));
    const mark=f.query.mock.calls.find(([sql])=>sql.includes('$.linkPassCompleted'));
    expect(mark[2]).toBe(insert[2]);
    expect(mark[1]).toEqual(['run','both','empty']);
    expect(insert[1]).toEqual(expect.arrayContaining(['link:test','root.0','malformed']));
    expect(f.query.mock.calls.some(([,args])=>args?.[0]==='READ' && args.includes('malformed'))).toBe(true);
    expect(f.links.download).not.toHaveBeenCalled();
  });

  it('stops at attachments without link discovery when the requested boundary excludes links', async () => {
    const f = fixture(1);
    f.integrations.findOwnedByIdOrThrow.mockResolvedValue({status:'ACTIVE',provider:'GOOGLE'});
    f.run.options_json = {...f.run.options_json,progressive:true,stopAfter:'ATTACHMENTS',sources:'both'};
    f.query.mockResolvedValueOnce([{id:'message',message_id:'m'}]);
    await f.service.step(f.run);
    expect(f.reader.durableParts).toHaveBeenCalledWith(expect.anything(),'m',undefined,'attachments');
  });

  it('preserves attachment-first discovery outside Gmail', async () => {
    const f = fixture(1);
    f.run.options_json = {...f.run.options_json,progressive:true,stopAfter:'COMPLETE',sources:'both'};
    f.query.mockResolvedValueOnce([{id:'message',message_id:'m'}]);
    await f.service.step(f.run);
    expect(f.reader.durableParts).toHaveBeenCalledWith(expect.anything(),'m',undefined,'attachments');
  });

  it('does not repeat the message scan in a progressive links-only run', async () => {
    const f = fixture(4);
    f.run.options_json = {...f.run.options_json,progressive:true,stopAfter:'COMPLETE',sources:'links'};
    await f.service.step(f.run);
    expect(f.reader.durableParts).not.toHaveBeenCalled();
    expect(f.query.mock.calls.some(([sql])=>sql.includes('$.linkPassCompleted'))).toBe(false);
  });

  it('downloads committed links with four slots while scanning, then waits for late links', async () => {
    const f = fixture(4);
    f.run.options_json = {...f.run.options_json, progressive:true, stopAfter:'COMPLETE', sources:'both', concurrency:4};
    const scanned = new Set<string>();
    const selected = new Map<string, {id: string; message_id: string; part_path: string}>();
    const reserved = new Set<string>();
    const finished = new Set<string>();
    let releaseScan!: () => void;
    const scanGate = new Promise<void>(resolve => { releaseScan = resolve; });
    let releaseDownloads!: () => void;
    const downloadGate = new Promise<void>(resolve => { releaseDownloads = resolve; });
    let firstFourStarted!: () => void;
    const firstFour = new Promise<void>(resolve => { firstFourStarted = resolve; });
    f.reader.durableParts.mockImplementation(async (_integration, message: string) => {
      if (message === 'late') await scanGate;
      return Array.from({ length: message === 'first' ? 5 : 1 }, (_, i) =>
        ({ path: 'link:' + message + '-' + i, filename: 'linked.pdf', mimeType: 'application/pdf',
          metadata: message === 'first' && i === 4 ? {linkDeferred:'LINK_AMBIGUOUS_ACTION'} : {} }));
    });
    f.query.mockImplementation(async (sql, params) => {
      if (sql.includes("'$.linkPassCompleted'") && sql.startsWith('SELECT')) {
        const message = ['first', 'late'].find(id => !scanned.has(id));
        return message ? [{id:message, message_id:message}] : [];
      }
      if (sql.startsWith('INSERT IGNORE INTO email_pipeline_artifacts')) {
        for (let i = 0; i < params.length; i += 9) {
          const [id,, message_id, part_path] = params.slice(i, i+4);
          selected.set(id, {id, message_id, part_path});
        }
      }
      if (sql.includes('JSON_SET(COALESCE(metadata_json')) scanned.add(params[1]);
      if (sql.startsWith('SELECT id,message_id,part_path') && params[1] === 'SELECTED') {
        return [...selected.values()].filter(row => scanned.has(row.message_id) && !reserved.has(row.id)
          && (!sql.includes("'$.linkDeferred') IS NULL") || row.part_path !== 'link:first-4'));
      }
      if (sql.includes("SET state='LINK_ATTEMPT_RESERVED'")) {
        expect(scanned.has(selected.get(params[0])!.message_id)).toBe(true);
        expect(reserved.has(params[0])).toBe(false);
        reserved.add(params[0]);
        return { affectedRows: 1 };
      }
      if (sql.startsWith('SELECT COALESCE(SUM')) return [{bytes:0}];
      if (sql.includes("state='DOWNLOADED'")) finished.add(params[3]);
      if (sql.includes('SET stage_index=?')) {
        expect(scanned.size).toBe(2);
        expect(finished.size).toBe(6);
      }
      return [];
    });
    f.links.download.mockImplementation(async (_url, context) => {
      await context.reserveBrowserAction();
      if (f.links.download.mock.calls.length === 4) firstFourStarted();
      await downloadGate;
      return {bytes:Buffer.from('%PDF-fixture')};
    });
    const running = f.service.step(f.run);
    try {
      await firstFour;
      expect(f.links.download).toHaveBeenCalledTimes(4);
      expect(scanned.has('late')).toBe(false);
      expect(f.query.mock.calls.some(([sql]) => sql.includes('SET stage_index=?'))).toBe(false);
    } finally {
      releaseScan();
      releaseDownloads();
      await running;
    }
    expect(f.links.download).toHaveBeenCalledTimes(6);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET stage_index=?'),[5,'RUNNING','run','lease']);
  });

  it('continues fetching attachments while one writer is blocked and advances after all writes', async () => {
    const f = fixture(3);
    f.run.options_json = {...f.run.options_json, progressive:true, stopAfter:'ATTACHMENTS', sources:'both', concurrency:4};
    const files = Array.from({length: 6}, (_, i) => ({id: String(i), message_id: String(i), part_path:'root.0'}));
    const written = new Set<string>();
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>(resolve => { releaseWrite = resolve; });
    let reachedSix!: () => void;
    const fetchedSix = new Promise<void>(resolve => { reachedSix = resolve; });
    f.reader.durableDownload.mockImplementation(async () => {
      if (f.reader.durableDownload.mock.calls.length === 6) reachedSix();
      return Buffer.from('%PDF-attachment');
    });
    f.store.downloadTransaction.mockImplementation(async (_run, save) => {
      await writeGate;
      await save({});
    });
    f.query.mockImplementation(async (sql, params) => {
      if (sql.startsWith('SELECT id,message_id,part_path') && params[1] === 'SELECTED') return files.filter(row => !written.has(row.id));
      if (sql.startsWith('SELECT COALESCE(SUM')) return [{bytes:0}];
      if (sql.includes("state='DOWNLOADED'")) written.add(params[3]);
      if (sql.includes('SET stage_index=?')) expect(written.size).toBe(6);
      return [];
    });
    const running = f.service.step(f.run);
    try {
      await fetchedSix;
      expect(f.store.downloadTransaction).toHaveBeenCalledTimes(1);
      expect(written.size).toBe(0);
    } finally {
      releaseWrite();
      await running;
    }
    expect(written.size).toBe(6);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET stage_index=?'),[4,'PAUSED','run','lease']);
  });

  it('downloads extracted PDFs directly over HTTPS and rejects revoked access before any supplier request', async () => {
    const { LinkDownloader } = await import('./links/link-downloader.service');
    const { GmailReaderService } = await import('../integrations/services/gmail-reader.service');
    const { ConnectedEmailProvider } = await import('../integrations/providers/connected-email.provider');
    const { ComposioGmailProvider } = await import('../integrations/providers/composio-gmail.provider');
    const { EmailProviderError } = await import('../integrations/providers/email-provider.error');
    const f = fixture(4);
    const account: any = { id:1, provider:'GOOGLE', status:'ACTIVE', connectionBackend:'COMPOSIO',
      connectedAccountId:'ca', firebaseId:f.run.owner };
    const db: any = {
      isEmailDocumentSearchAuthorized: jest.fn().mockResolvedValue(true),
      findByConnectedAccountId: jest.fn().mockResolvedValue(account),
      expireConnectedAccount: jest.fn(),
    };
    const url = 'https://docs.example.org/invoice.pdf';
    const client: any = { assertAccount: jest.fn().mockResolvedValue(true), execute: jest.fn() };
    const gmail = new ComposioGmailProvider(client, db, {} as any);
    const reader = new GmailReaderService(db, new ConnectedEmailProvider(gmail, {} as any, db));
    const bytes = Buffer.from('%PDF-test');
    const network = { get: jest.fn().mockResolvedValue({ status:200, bytes }) };
    const downloader = new LinkDownloader(network as any, {} as any, f.pdf);
    const service = new EmailPipelineService(f.store, reader, db, f.routing, f.storage, f.intake, f.ai, f.pdf, downloader);
    const trace = {runId:f.run.id, stage:'LINKS' as const, record:jest.fn()};
    await pipelineTrace.run(trace, async () => {
      const [part] = await reader.durableParts(account, 'm', {
        id:'m', payload:{mimeType:'text/html', headers:[{name:'From',value:'supplier@example.org'}],
          body:{data:Buffer.from('<a href="'+url+'">Download invoice</a>').toString('base64url')}},
      }, 'links');
      const run = (id: string) => (service as any).downloadRows(f.run, account, 'LINKS', [
        {id, message_id:'m', part_path:part.path},
      ]);
      f.query.mockImplementation(async sql => sql.startsWith('SELECT COALESCE(SUM') ? [{bytes:0}] : []);
      await run('allowed');
      expect(client.assertAccount).toHaveBeenCalledTimes(1);
      expect(network.get).toHaveBeenCalledWith(url, expect.any(AbortSignal));
      expect(f.pdf.inspect).toHaveBeenCalledWith(bytes);
      expect(f.query.mock.calls.filter(([sql]) => sql.includes("state='DOWNLOADED'"))).toHaveLength(1);

      client.assertAccount.mockRejectedValueOnce(new EmailProviderError('AUTH'));
      await run('revoked');
      expect(db.expireConnectedAccount).toHaveBeenCalledWith('ca', f.run.owner);
      expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET state=?'), ['FAILED','revoked',f.run.id]);
      expect(network.get).toHaveBeenCalledTimes(1);
      expect(f.pdf.inspect).toHaveBeenCalledTimes(1);
      expect(client.execute).not.toHaveBeenCalled();
      expect(client.assertAccount).toHaveBeenCalledTimes(2);
    });
  });

  it('refills across SELECT pages while a browser job runs and waits for its final write', async () => {
    const f = fixture(4);
    const rows = Array.from({length: 29}, (_, i) => ({id: String(i), message_id: String(i), part_path:'link:x'}));
    const saved = new Set<string>();
    let release!: () => void, signalLast!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const last = new Promise<void>(resolve => { signalLast = resolve; });
    f.query.mockImplementation(async (sql, params) => {
      if (sql.startsWith('SELECT id,message_id,part_path') && params[1] === 'SELECTED')
        return rows.filter(row => !saved.has(row.id)).slice(0, 20);
      if (sql.includes("state='DOWNLOADED'")) saved.add(params[3]);
      if (sql.startsWith('SELECT COALESCE(SUM')) return [{bytes:0}];
      return [];
    });
    f.reader.assertLinkedSource.mockImplementation(async (_, id) => id);
    f.links.download.mockImplementation(async (id, context) => {
      if (id === '0') {
        await context.onBrowserFallback(new AbortController().signal);
        await gate;
      }
      if (id === '28') signalLast();
      return {bytes:Buffer.from('%PDF-fixture')};
    });
    const running = (f.service as any).processLinkPass(f.run, {status:'ACTIVE'}, new AbortController());
    try {
      await last;
      expect(saved.has('0')).toBe(false);
      expect(f.query.mock.calls.some(([sql]) => sql.includes('SET stage_index=?'))).toBe(false);
    } finally {
      release();
      await running;
    }
    expect(saved.size).toBe(29);
    expect(f.links.download).toHaveBeenCalledTimes(29);
    expect(f.query.mock.calls.some(([sql]) => sql.includes('SET stage_index=?'))).toBe(true);
  });

  it('releases direct download slots as soon as a link enters the Chrome lane', async () => {
    const f = fixture(4);
    const rows = Array.from({length: 5}, (_, i) => ({id: String(i), message_id: String(i), part_path:'link:x'}));
    f.query.mockImplementation(async sql => sql.startsWith('SELECT id,message_id,part_path') ? rows.splice(0, 20)
      : sql.startsWith('SELECT COALESCE(SUM') ? [{bytes:0}] : []);
    let releaseBrowser!: () => void;
    const browser = new Promise<void>(resolve => { releaseBrowser = resolve; });
    let fifthStarted!: () => void;
    const fifth = new Promise<void>(resolve => { fifthStarted = resolve; });
    f.links.download.mockImplementation(async (_url, context) => {
      if (f.links.download.mock.calls.length === 5) fifthStarted();
      await context.onBrowserFallback(new AbortController().signal);
      await browser;
      return {bytes:Buffer.from('%PDF-fixture')};
    });
    const running = (f.service as any).processLinkPass(f.run, {status:'ACTIVE'}, new AbortController());
    try {
      await fifth;
      expect(f.links.download).toHaveBeenCalledTimes(5);
      expect(f.query.mock.calls.some(([sql]) => sql.includes("state='DOWNLOADED'"))).toBe(false);
    } finally {
      releaseBrowser();
      await running;
    }
  });

  it('runs downstream document stages while attachment downloads are still active', async () => {
    const f = fixture(3);
    f.run.options_json = {...f.run.options_json,progressive:true,stopAfter:'COMPLETE',sources:'both'};
    const laneCalls: string[] = [];
    let release!: () => void;
    const downloading = new Promise<void>(resolve => {release=resolve;});
    let releaseStore!: () => void;
    const storing = new Promise<void>(resolve => {releaseStore=resolve;});
    const steps = jest.spyOn(f.service as any,'processStage').mockImplementation(async (_run,_integration,stage:string,primary=true) => {
      laneCalls.push(stage);
      if (stage==='ATTACHMENTS') await downloading;
      else expect(primary).toBe(false);
      if (stage==='STORE') await storing;
      if (stage==='QUEUE') releaseStore();
      if (stage==='COMPLETE') release();
    });
    await f.service.step(f.run);
    expect(laneCalls).toEqual(['ATTACHMENTS','INSPECT','STORE','QUEUE','ANALYZE','COMPLETE']);
    expect(steps.mock.calls.some(call=>call[2]==='LINKS')).toBe(false);
  });

  it('starts the link scan after the last attachment is saved while document finalization is still active', async () => {
    const f = fixture(3);
    f.run.options_json = {...f.run.options_json, progressive:true, stopAfter:'COMPLETE', sources:'both'};
    let releaseDownload!: (bytes: Buffer) => void;
    const download = new Promise<Buffer>(resolve => { releaseDownload = resolve; });
    let releaseFinalization!: () => void;
    const finalization = new Promise<void>(resolve => { releaseFinalization = resolve; });
    const attachment = {id:'attachment', message_id:'m', part_path:'file'};
    let saved = false;
    let stageCommitted = false;
    let linkScanned = false;
    const processStage = (f.service as any).processStage.bind(f.service);
    jest.spyOn(f.service as any, 'processStage').mockImplementation(async (...args) =>
      args[2] === 'COMPLETE' ? finalization : processStage(...args));
    f.reader.durableDownload.mockReturnValue(download);
    f.reader.durableParts.mockImplementation(async () => {
      expect(stageCommitted).toBe(true);
      linkScanned = true;
      return [];
    });
    let scanSaved = false;
    f.query.mockImplementation(async (sql, params) => {
      if (sql.startsWith('SELECT id,message_id,part_path') && params[2] === 'attachment') return saved ? [] : [attachment];
      if (sql.startsWith('SELECT COALESCE(SUM')) return [{bytes:0}];
      if (sql.includes("state='DOWNLOADED'")) saved = true;
      if (sql.includes('SET stage_index=?') && params[0] === 4) {
        expect(saved).toBe(true);
        stageCommitted = true;
      }
      if (sql.includes("'$.linkPassCompleted'") && sql.startsWith('SELECT')) return scanSaved ? [] : [{id:'message',message_id:'m'}];
      if (sql.includes('JSON_SET(COALESCE(metadata_json')) scanSaved = true;
      return [];
    });
    const running = f.service.step(f.run);
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(linkScanned).toBe(false);
      releaseDownload(Buffer.from('%PDF-attachment'));
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(linkScanned).toBe(true);
      expect(f.store.event).not.toHaveBeenCalledWith(expect.anything(),'LINKS','WAIT_FINISHED',
        expect.objectContaining({reason:'IN_FLIGHT_DOWNSTREAM_DRAIN'}));
    } finally {
      releaseDownload(Buffer.from('%PDF-attachment'));
      releaseFinalization();
      await running;
    }
    expect(f.reader.durableParts).toHaveBeenCalledTimes(1);
    expect(f.store.event).toHaveBeenCalledWith(expect.anything(),'LINKS','WAIT_FINISHED',
      expect.objectContaining({reason:'IN_FLIGHT_DOWNSTREAM_DRAIN'}));
  });

  it('marks the second artifact for the same progressive import as duplicate', async () => {
    const f = fixture(6);
    f.run.options_json = {...f.run.options_json,progressive:true,stopAfter:'COMPLETE',sources:'both'};
    const rows = [{id:'attachment',message_id:'a',part_path:'root.1',content_hash:'same'}, {id:'link',message_id:'b',part_path:'link:x',content_hash:'same'}];
    f.storage.accept.mockResolvedValue({id:42,duplicate:false});
    const stored: string[] = [];
    let firstSaved = false;
    f.query.mockImplementation(async (sql, params) => {
      if (sql.startsWith('SELECT id,message_id')) return params[1]==='INSPECTED' ? rows : [];
      if (sql.startsWith('SELECT content')) return [{content:Buffer.from('%PDF-verified')}];
      if (sql.startsWith('SELECT email_work_state')) return [{email_work_state:'PIPELINE_HELD'}];
      if (sql.startsWith('SELECT id FROM email_pipeline_artifacts')) return firstSaved ? [{id:'attachment'}] : [];
      if (sql.startsWith('UPDATE email_pipeline_artifacts SET import_id')) {
        stored.push(params[1]); firstSaved=true;
      }
      return [];
    });
    const service = f.service as any;
    await service.processStage(f.run,{status:'ACTIVE'},'STORE',false);
    expect(stored).toEqual(['STORED','DUPLICATE']);
  });

  it('reads stage-specific limits only from the backend configuration', () => {
    const before = process.env.EMAIL_PIPELINE_ATTACHMENTS_SLOTS;
    try {
      process.env.EMAIL_PIPELINE_ATTACHMENTS_SLOTS = '6';
      expect(progressiveStageSlots().ATTACHMENTS).toBe(6);
      process.env.EMAIL_PIPELINE_ATTACHMENTS_SLOTS = '13';
      expect(() => progressiveStageSlots()).toThrow('INVALID_EMAIL_PIPELINE_ATTACHMENTS_SLOTS');
    } finally {
      if (before===undefined) delete process.env.EMAIL_PIPELINE_ATTACHMENTS_SLOTS;
      else process.env.EMAIL_PIPELINE_ATTACHMENTS_SLOTS=before;
    }
  });
  it('FILTER records a disabled link as skipped',async()=>{
    const f=fixture(2);f.query.mockImplementation(async s=>s.startsWith('SELECT id,message_id')?[{id:'link',part_path:'link:x',metadata_json:{}}]:[]);await f.service.step(f.run);
    expect(f.store.event).toHaveBeenCalledWith(f.run,'FILTER','SKIPPED',{itemId:'link',reason:'SOURCE_DISABLED'});expect(f.links.download).not.toHaveBeenCalled();
  });
  it('downloads attachments into bounded temporary storage without Drive/PDF/AI',async()=>{
    const f=fixture(3);f.query.mockImplementation(async s=>s.startsWith('SELECT id,message_id')?[{id:'a',message_id:'m',part_path:'root.1'}]:s.includes('SUM(size_bytes)')?[{bytes:0}]:[]);await f.service.step(f.run);
    expect(f.reader.durableDownload).toHaveBeenCalled();expect(f.storage.accept).not.toHaveBeenCalled();expect(f.pdf.inspect).not.toHaveBeenCalled();expect(f.links.download).not.toHaveBeenCalled();expect(f.ai.enqueue).not.toHaveBeenCalled();
  });
  it('makes no link call when links were filtered out',async()=>{const f=fixture(4);await f.service.step(f.run);expect(f.links.download).not.toHaveBeenCalled();});
  it('stores an already downloaded link and records a cleanup warning instead of a failure', async () => {
    const f = fixture(4);
    f.run.options_json.sources = 'links';
    f.query.mockImplementation(async sql => sql.startsWith('SELECT id,message_id')
      ? [{id:'file',message_id:'m',part_path:'link:x'}]
      : sql.includes('SUM(size_bytes)') ? [{bytes:0}] : []);
    f.links.download.mockResolvedValue({bytes:Buffer.from('%PDF-verified'),diagnostic:{stage:'cleanup',cleanupFailed:true}});
    await f.service.step(f.run);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining("state='DOWNLOADED'"),expect.any(Array),expect.anything());
    expect(f.store.event).toHaveBeenCalledWith(f.run,'LINKS','WARNING',{
      itemId:'file',linkDiagnostic:{stage:'cleanup',cleanupFailed:true},
    });
    expect(f.query.mock.calls.some(([sql,params]) => sql.startsWith('UPDATE email_pipeline_artifacts SET state=') && params[0]==='FAILED')).toBe(false);
  });
  it('uses one immediate source check, then rechecks every subsequent action including revocation', async () => {
    const f=fixture(4);
    f.run.options_json.sources='links';
    f.query.mockImplementation(async sql => sql.startsWith('SELECT id,message_id') ? [{id:'a',message_id:'m',part_path:'link:x'}] : []);
    const calls: number[]=[];
    f.reader.assertLinkedSource.mockResolvedValueOnce('https://docs.example.org/a').mockRejectedValue(Error('revoked'));
    f.links.download.mockImplementation(async (_url,context)=>{
      await context.assertAllowed();
      calls.push(f.reader.assertLinkedSource.mock.calls.length);
      await context.assertAllowed();
      calls.push(-1);
    });
    await f.service.step(f.run);
    expect(calls).toEqual([1]);
    expect(f.reader.assertLinkedSource).toHaveBeenCalledTimes(2);
    expect(f.query.mock.calls.some(([sql])=>sql.includes("state='DOWNLOADED'"))).toBe(false);
  });

  it('reserves preflight before reading and fences a browser action before it can run', async () => {
    const f=fixture(4);
    f.run.options_json.sources='links';
    f.query.mockImplementation(async sql => sql.startsWith('SELECT id,message_id') ? [{id:'a',message_id:'m',part_path:'link:x'}]
      : sql.includes('SUM(size_bytes)') ? [{bytes:0}]
      : sql.includes("SET state='LINK_ATTEMPT_RESERVED'") ? {affectedRows:1} : []);
    f.links.download.mockImplementation(async (_url, context) => {
      expect(f.query.mock.calls.some(([sql,args]) => sql.startsWith('UPDATE email_pipeline_artifacts SET state=') && args[0]==='LINK_PREFLIGHT')).toBe(true);
      await context.reserveBrowserAction();
      return {bytes:Buffer.from('%PDF-fixture')};
    });
    await f.service.step(f.run);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining("SET state='LINK_ATTEMPT_RESERVED'"), ['a','run'], expect.anything());
  });
  it('recovers only a first interrupted preflight and preserves paid or ambiguous outcomes', async () => {
    const f=fixture(4);
    f.query.mockResolvedValueOnce([
      {id:'safe',state:'LINK_PREFLIGHT',retried:null},
      {id:'replayed',state:'LINK_PREFLIGHT',retried:1},
      {id:'unknown',state:'LINK_ATTEMPT_RESERVED',retried:null},
    ]);
    await (f.service as any).recoverLinkAttempts(f.run);
    expect(f.query.mock.calls.slice(1).map(([,args]) => [args[0],args[2]])).toEqual([
      ['SELECTED','safe'],['FAILED','replayed'],['FAILED','unknown'],
    ]);
    expect(f.store.event).toHaveBeenCalledWith(f.run,'LINKS','RETRY',{itemId:'safe',reason:'LINK_PREFLIGHT_INTERRUPTED_REQUEUED'});
    expect(f.store.event).toHaveBeenCalledWith(f.run,'LINKS','FAILED',{
      itemId:'unknown',code:'LINK_ATTEMPT_INTERRUPTED',reason:'NO_SAVED_RESULT_AFTER_WORKER_INTERRUPTION',
    });
  });
  it('INSPECT performs only lightweight inspection and no Drive work',async()=>{
    const f=fixture(5);f.query.mockImplementation(async s=>s.startsWith('SELECT id,message_id')?[{id:'a',mime_type:'application/pdf'}]:s.includes('SELECT content')?[{content:Buffer.from('%PDF-')}]:[]);await f.service.step(f.run);expect(f.pdf.inspect).toHaveBeenCalled();expect(f.storage.accept).not.toHaveBeenCalled();expect(f.ai.enqueue).not.toHaveBeenCalled();
  });
  it('STORE holds imported work so background workers cannot start AI',async()=>{
    const f=fixture(6);f.query.mockImplementation(async(s,p)=>s.startsWith('SELECT id,message_id')?(p[1]==='INSPECTED'?[{id:'a',message_id:'m',part_path:'root.1',metadata_json:{}}]:[]):s.includes('SELECT content')?[{content:Buffer.from('pdf')}]:s.includes('SELECT email_work_state')?[{email_work_state:'PIPELINE_HELD'}]:[]);await f.service.step(f.run);
    expect(f.storage.accept).toHaveBeenCalledWith(expect.anything(),expect.anything(),expect.any(Buffer),{hold:true});expect(f.ai.enqueue).not.toHaveBeenCalled();
  });
  it('fences work before all remote operations',async()=>{const f=fixture();f.store.measured.mockImplementation(async()=>{await f.store.fence();});f.store.fence.mockRejectedValue(Error('PIPELINE_LEASE_LOST'));await expect(f.service.step(f.run)).rejects.toThrow('PIPELINE_LEASE_LOST');expect(f.reader.durablePage).not.toHaveBeenCalled();});
  it('rejects legacy continuation without changing the previous trial',async()=>{const f=fixture();f.query.mockResolvedValue([{state:'PAUSED',stage_index:2,options_json:{sources:'attachments',concurrency:2}}]);await expect(f.service.resume('owner','run',{options:{stopAfter:'STORE',sources:'both',concurrency:2}})).rejects.toThrow();});
  it('cancel targets held jobs, never cancels/replays paid in-flight work',async()=>{const f=fixture();f.store.owned=jest.fn().mockResolvedValue(f.run);await f.service.cancel('owner','run');const sql=f.query.mock.calls.map(([s])=>s).join('\n');expect(sql).toContain("state='PAUSED'");expect(sql).not.toContain('DELETE');expect(sql).not.toContain("state='IN_FLIGHT'");});
});
describe('held work and transaction safety',()=>{
  it('keeps cancelled diagnostics outside legacy status recomputation',async()=>{
    const f=fixture();f.store.owned=jest.fn().mockResolvedValue(f.run);await f.service.cancel('owner','run');
    const sql=f.query.mock.calls.find(([s])=>s.startsWith('UPDATE email_import_runs'))![0];const marker=/pull_state='([^']+)'/.exec(sql)![1];
    const db:any={query:jest.fn().mockResolvedValue([])};await new EmailIntakeStore(db).runs('owner');
    expect(marker.length).toBeLessThanOrEqual(16);expect(marker.startsWith('DIAGNOSTIC')).toBe(true);expect(db.query.mock.calls[0][0]).toContain("NOT LIKE 'DIAGNOSTIC%'");
  });
  it('ANALYZE can pause with the saved result without releasing finalization',async()=>{
    const f=fixture(8);f.query.mockImplementation(async s=>s.startsWith('SELECT COUNT')?[{n:0}]:[]);await f.service.step(f.run);
    expect(f.query.mock.calls.some(([s])=>s.includes("IF(email_work_state='PIPELINE_RESULT_HELD'"))).toBe(false);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET stage_index=?'),[9,'PAUSED','run','lease']);
  });
  it('COMPLETE moves the retained file before releasing its saved result',async()=>{
    const f=fixture(9);f.storage.businesses={findOneBy:jest.fn().mockResolvedValue({driveInboxFolderId:'inbox',driveProcessedFolderId:'processed'})};f.storage.drive={getIntakeFileMetadata:jest.fn().mockResolvedValue({parents:['staging']}),moveFile:jest.fn().mockResolvedValue(undefined)};
    f.query.mockImplementation(async s=>s.startsWith('SELECT a.id artifact_id')?[{artifact_id:'a',id:42,business_number:'b',drive_file_id:'file',drive_folder_id:'staging'}]:s.startsWith('SELECT COUNT')?[{n:0}]:[]);
    await f.service.step(f.run);const release=f.query.mock.calls.findIndex(([s])=>s.startsWith('UPDATE imported_documents SET drive_folder_id='));
    expect(release).toBeGreaterThanOrEqual(0);expect(f.storage.drive.moveFile.mock.invocationCallOrder[0]).toBeLessThan(f.query.mock.invocationCallOrder[release]);
    expect(f.query.mock.calls[release][1]).toEqual(['inbox',42,'run','owner']);
  });
  it('retains a failed document result and releases the next document', async () => {
    const f = fixture(9);
    f.storage.businesses = {findOneBy:jest.fn().mockResolvedValue({driveInboxFolderId:'inbox',driveProcessedFolderId:'processed'})};
    f.storage.drive = {
      getIntakeFileMetadata:jest.fn().mockRejectedValueOnce(Object.assign(Error('discard private URL'),{code:404}))
        .mockResolvedValueOnce({parents:['inbox']}),
    };
    f.query.mockImplementation(async sql => sql.startsWith('SELECT a.id artifact_id') ? [
      {artifact_id:'bad',id:42,drive_file_id:'file-a'}, {artifact_id:'good',id:43,drive_file_id:'file-b'},
    ] : sql.startsWith('SELECT COUNT') ? [{n:sql.includes('email_pipeline_artifacts WHERE') ? 1 : 0}] : []);
    await f.service.step(f.run);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining("state='FAILED' WHERE run_id=? AND import_id=?"),['run',42]);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET drive_folder_id='),['inbox',43,'run','owner']);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET stage_index=?'),[10,'ATTENTION','run','lease']);
    expect(f.query.mock.calls.filter(([sql])=>sql.startsWith('SELECT a.id artifact_id'))[0][0]).toContain('SELECT MIN(x.id)');
  });

  it('records provider, preparation, result write, and queue time on a completed analysis', async () => {
    const f = fixture(8);
    f.query.mockImplementation(async sql => sql.includes('j.timings_json') ? [{
      id:'a',state:'COMPLETED',created_at:new Date(0),started_at:new Date(2000),finished_at:new Date(4500),
      timings_json:{preparationMs:100,providerCallMs:1200,saveResultMs:350,completionMs:50},
    }] : sql.startsWith('SELECT COUNT') ? [{n:0}] : []);
    await f.service.step(f.run);
    const events = f.store.recordBatch.mock.calls[0][2];
    expect(events.map(event=>[event.input.reason,event.input.elapsedMs ?? event.input.waitMs])).toEqual([
      ['DOCUMENT_AI_QUEUE_WAIT',2000],['DOCUMENT_AI_FILE_PREPARATION',100],['DOCUMENT_AI_PROVIDER_CALL',1200],
      ['DOCUMENT_AI_RESULT_WRITE',350],['DOCUMENT_AI_JOB_COMPLETION',50],
    ]);
  });

  it.each([true,false])('reuses PDF inspection only for exact matching bytes (match=%s)',async matching=>{
    const bytes=Buffer.from('%PDF-trusted');const hash=require('crypto').createHash('sha256').update(bytes).digest('hex');
    const store:any={enabled:()=>true,query:jest.fn().mockRejectedValue(Error('STORAGE_BOUNDARY'))};
    const business:any={findOneBy:jest.fn().mockResolvedValue({firebaseId:'u',businessNumber:'b',driveFolderId:'f',driveInboxFolderId:'i'})};
    const pdf:any={inspect:jest.fn().mockRejectedValue(Error('INSPECTION_REQUIRED'))};
    const storage=new EmailIntakeStorage(store,business,{findOneBy:jest.fn().mockResolvedValue(null)} as any,{} as any,{} as any,pdf);
    await expect(storage.accept({id:'run',firebase_id:'u',business_number:'b'} as any,{mime_type:'application/pdf',source_metadata_json:{}} as any,bytes,{inspection:{hash:matching?hash:'b'.repeat(64),result:{kind:'readable',pages:1}}})).rejects.toThrow(matching?'STORAGE_BOUNDARY':'INSPECTION_REQUIRED');
    expect(pdf.inspect).toHaveBeenCalledTimes(matching?0:1);
  });
  it('QUEUE creates a paused job without a dispatch or provider call',async()=>{
    const f=fixture(7);const profile=jest.spyOn(capacity,'capacityProfile').mockReturnValue({key:'test',provider:'anthropic'} as any);
    f.query.mockImplementation(async(s)=>s.startsWith('SELECT id,message_id')?[{id:'a',import_id:42}]:s.startsWith('SELECT * FROM imported_documents')?[{id:42,business_number:'b',content_hash:'a'.repeat(64),drive_file_id:'drive',drive_folder_id:'folder'}]:[]);f.ai.enqueue.mockResolvedValue({id:'job'});
    try{await f.service.step(f.run);expect(f.ai.enqueue.mock.calls[0][0]).toEqual(expect.objectContaining({paused:true,context:{importId:42,pipelineRunId:'run'}}));expect(f.ai.dispatch).not.toHaveBeenCalled();expect(f.reader.durableDownload).not.toHaveBeenCalled();}finally{profile.mockRestore();}
  });
  it('writes PAUSED into the real queue reservation contract',async()=>{
    const manager:any={query:jest.fn().mockResolvedValueOnce({affectedRows:1}).mockResolvedValueOnce([{id:'j',state:'PAUSED'}])};
    const db:any={query:jest.fn()};const store=new DocumentAiStore(db);
    await store.enqueue({owner:'u',business:'b',hash:'a'.repeat(64),purpose:'GMAIL',source:'GMAIL',filename:'x.pdf',mimeType:'application/pdf',size:10,policy:'v',fileId:'file',paused:true},{provider:'anthropic',model:'model',key:'key'} as any,manager);
    expect(manager.query.mock.calls[0][1]).toContain('PAUSED');expect(db.query).not.toHaveBeenCalled();
  });
  it('recovers a same-run held import without uploading or treating it as an older duplicate',async()=>{
    const work={id:42,email_work_state:'PIPELINE_HELD',email_run_id:'run'};
    const store:any={enabled:()=>true,work:jest.fn().mockResolvedValue(work)};
    const businesses:any={findOneBy:jest.fn().mockResolvedValue({firebaseId:'u',businessNumber:'b',driveFolderId:'f',driveInboxFolderId:'i'})};
    const imports:any={findOneBy:jest.fn().mockResolvedValue({id:42})};const drive:any={uploadProtectedFile:jest.fn()};
    const storage=new EmailIntakeStorage(store,businesses,imports,drive,{} as any,{} as any);
    const result=await storage.accept({id:'run',firebase_id:'u',business_number:'b'} as any,{mime_type:'application/pdf',source_metadata_json:{}} as any,Buffer.from('%PDF-x'),{hold:true});
    expect(result).toEqual({id:42,duplicate:false});expect(drive.uploadProtectedFile).not.toHaveBeenCalled();
  });
  it('does not acquire a second connection for telemetry inside a fenced transaction',async()=>{
    const db:any={query:jest.fn()},manager:any={query:jest.fn().mockResolvedValue([])},record=jest.fn();
    const store=new EmailPipelineStore(db);
    await pipelineTrace.run({runId:'r',stage:'QUEUE',record},()=>store.query('SELECT id FROM email_pipeline_runs FOR UPDATE',[],manager));
    expect(manager.query).toHaveBeenCalledTimes(1);expect(db.query).not.toHaveBeenCalled();expect(record).not.toHaveBeenCalled();
  });
});
describe('diagnostic access and telemetry',()=>{
  it.each([{user:{firebaseId:'u',actorFirebaseId:'v'}},{user:{firebaseId:'u'},isDelegatedAccess:true},{user:{firebaseId:'u'},isAdminImpersonation:true},{}])('rejects non-owner access',async request=>{const p:any={store:{available:jest.fn()}};await expect(new EmailPipelineController(p).capabilities(request)).rejects.toThrow();expect(p.store.available).not.toHaveBeenCalled();});
  it('records dependency failure without leaking the provider message',async()=>{const record=jest.fn().mockResolvedValue(undefined);await expect(pipelineTrace.run({runId:'r',stage:'READ',record},()=>pipelineTimed('MAIL_PROVIDER',async()=>{throw Object.assign(Error('secret'),{code:'ECONNRESET'});}))).rejects.toThrow('secret');expect(record).toHaveBeenCalledWith('DEPENDENCY_FAILED',expect.objectContaining({code:'ECONNRESET',reason:'MAIL_PROVIDER'}));expect(JSON.stringify(record.mock.calls)).not.toContain('secret');});
  it('records only allowlisted link failure details in the run report', async () => {
    const db: any = {query:jest.fn().mockResolvedValue([])};
    const store = new EmailPipelineStore(db);
    jest.spyOn(store, 'fence').mockResolvedValue(undefined);
    const error = Object.assign(new Error('secret URL'), {
      code:'LINK_DOWNLOAD_UNAVAILABLE',
      diagnostic:{stage:'direct_fetch',httpStatus:503,reason:'secret token',url:'secret URL'},
    });
    await expect(store.measured({id:'run'} as any,'LINKS',async () => { throw error; },'link')).rejects.toBe(error);
    const details = JSON.parse(db.query.mock.calls.at(-1)[1][6]);
    expect(details).toEqual({code:'LINK_DOWNLOAD_UNAVAILABLE',causeCode:'LINK_DOWNLOAD_UNAVAILABLE',
      linkDiagnostic:{stage:'direct_fetch',httpStatus:503}});
  });
  it('does not access schema when diagnostics are disabled',async()=>{const original=process.env.EMAIL_PIPELINE_ENABLED;delete process.env.EMAIL_PIPELINE_ENABLED;const db:any={query:jest.fn()};try{expect(await new EmailPipelineStore(db).available()).toBe(false);expect(db.query).not.toHaveBeenCalled();}finally{if(original===undefined)delete process.env.EMAIL_PIPELINE_ENABLED;else process.env.EMAIL_PIPELINE_ENABLED=original;}});
  it('clamps event times and allowlists fields',async()=>{const db:any={query:jest.fn().mockResolvedValue([])};const store=new EmailPipelineStore(db);await store.event({id:'r'} as any,'LIST','SUCCEEDED',{elapsedMs:-1,waitMs:-2,secret:'must not leak'} as any);expect(db.query.mock.calls[0][1].slice(4,6)).toEqual([0,0]);expect(JSON.stringify(db.query.mock.calls)).not.toContain('must not leak');});
});

describe('Gmail diagnostics in the run report', () => {
  it('counts overlapping calls once per metric and leaves old runs without new measurements', async () => {
    const spans = [
      {reason:'GMAIL_ACCOUNT_CHECK',elapsedMs:100,at:new Date(100)},
      {reason:'GMAIL_ACCOUNT_CHECK',elapsedMs:100,at:new Date(140)},
      {reason:'GMAIL_MESSAGE_FETCH',elapsedMs:300,at:new Date(450)},
      {reason:'GMAIL_MESSAGE_FETCH',elapsedMs:100,at:new Date(470)},
      {reason:'GMAIL_BATCH_PROXY_HTTP',elapsedMs:250,at:new Date(400)},
      {reason:'GMAIL_BATCH_RESPONSE_DOWNLOAD',elapsedMs:65,at:new Date(520)},
      {reason:'EMAIL_READ_DB_WRITE',elapsedMs:25,at:new Date(530)},
    ];
    const db:any = {query:jest.fn(async (sql: string) => {
      if (sql.startsWith('SELECT TIMESTAMPDIFF')) return [{elapsedMs:600}];
      if (sql.startsWith('SELECT stage,MIN')) return [{stage:'READ'}];
      if (sql.startsWith('SELECT at,elapsed_ms')) return spans;
      if (sql.startsWith('SELECT MAX(at)')) return [{}];
      return [];
    })};
    const store = new EmailPipelineStore(db);
    jest.spyOn(store,'owned').mockResolvedValue({id:'run',state:'PAUSED'} as any);
    expect((await store.report('run','owner')).readProviderTimings).toEqual({accountCheckMs:140,messageFetchMs:320,batchProxyMs:250,batchResponseDownloadMs:65,databaseWriteMs:25});
    spans.length = 0;
    expect((await store.report('run','owner')).readProviderTimings).toBeUndefined();
  });

  it('stores host samples on a separate stage without changing the run elapsed time', async () => {
    const summary = {stage:'READ',samples:3,peakHostCpuPct:84,minHostFreeMiB:670,peakNodeCpuPct:78,peakNodeRssMiB:532,peakNodeDelayMs:75};
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith('SELECT TIMESTAMPDIFF')) return [{elapsedMs:600}];
      if (sql.startsWith('SELECT stage,MIN')) return [{stage:'READ',wallMs:500}];
      if (sql.includes("stage='RUNTIME' GROUP BY")) return [summary];
      if (sql.startsWith('SELECT MAX(at)')) return [{}];
      return [];
    });
    const store = new EmailPipelineStore({query} as any);
    jest.spyOn(store,'owned').mockResolvedValue({id:'run',state:'PAUSED'} as any);
    const report = await store.report('run','owner');
    expect(report.runtime).toEqual([summary]);
    expect(report.run.elapsedMs).toBe(600);
    expect(query.mock.calls.find(([sql]) => sql.startsWith('SELECT stage,MIN'))?.[0]).toContain("NOT IN ('RESET','RUNTIME')");
    const runtime = {windowMs:2000,hostCpuPct:84,nodeCpuPct:78,hostUsedMemoryPct:92,hostFreeMiB:670,nodeRssMiB:532,nodeHeapMiB:210,nodeDelayP95Ms:21,nodeDelayMaxMs:75};
    await store.recordBatch({id:'run'} as any,'RUNTIME',[{at:new Date(500),outcome:'RUNTIME_SAMPLE',input:{reason:'READ',runtime}}]);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining('INSERT INTO email_pipeline_events'),
      ['run','RUNTIME',null,'RUNTIME_SAMPLE',0,0,JSON.stringify({reason:'READ',runtime}),new Date(500)]);
  });

  it('writes attributed events with their original timestamps using one database call', async () => {
    const db:any = {query:jest.fn().mockResolvedValue(undefined)};
    const store = new EmailPipelineStore(db);
    const first = new Date(123);
    const second = new Date(456);
    await store.recordBatch({id:'run'} as any,'READ',[
      {outcome:'DEPENDENCY_STARTED',input:{reason:'GMAIL_ACCOUNT_CHECK'},at:first},
      {outcome:'DEPENDENCY_SUCCEEDED',input:{reason:'GMAIL_ACCOUNT_CHECK',elapsedMs:333},at:second},
    ]);
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls[0][1][7]).toBe(first);
    expect(db.query.mock.calls[0][1][15]).toBe(second);
  });
});

it('protects every diagnostic route with authentication and the real admin guard', async () => {
  expect(Reflect.getMetadata(GUARDS_METADATA, EmailPipelineController)).toEqual([FirebaseAuthGuard, AdminGuard]);
  const guard = new AdminGuard({isAdmin: async () => false} as any);
  const context = {switchToHttp: () => ({getRequest: () => ({user: {firebaseId:'owner'}})})};
  await expect(guard.canActivate(context as any)).rejects.toThrow('Admin access required');
});

describe('verified receipt fallback', () => {
  it.each([true,false])('waits for primary STORE and requires a retained original (%s)', async present => {
    const f = fixture(6);
    const inspection_json = { edition: {kind:'copy', fingerprint:'stamp'} };
    f.query.mockImplementation(async (sql:string, args:any[]) => {
      if (sql.startsWith('SELECT id,message_id') && args[1] === 'INSPECTED')
        return [{kind:'link', id:'backup', message_id:'msg', inspection_json}];
      if (sql.startsWith('SELECT content,inspection_json')) return [{content:Buffer.from('pdf'), inspection_json}];
      if (sql.startsWith('SELECT a.import_id')) return present ? [{import_id:13}] : [];
      return [];
    });
    await (f.service as any).processStage(f.run, {}, 'STORE', false);
    expect(f.storage.accept).not.toHaveBeenCalled();
    await (f.service as any).processStage(f.run, {}, 'STORE');
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('d.drive_file_id IS NOT NULL'),
      ['owner','run','msg','stamp'], expect.anything());
    expect(f.storage.accept).toHaveBeenCalledTimes(present ? 0 : 1);
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET import_id=?,state=?'),
      [present ? 13 : 42, present ? 'DUPLICATE' : 'STORED','backup','run'], expect.anything());
  });
});
