import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { appendLinkEvent, hasUnresolvedUnlink, lockUndo } from './link-history';

const socketPath = process.env.INSTALLMENT_TEST_SOCKET;
const sample = {owner:'Tenant', business:'Biz', transactionId:7, documentId:9, action:'unlink' as const,
  reason:'supplier', note:' הערה ', score:1200000, doc:{supplier:'Test supplier'}, charge:{merchantName:'Test merchant'},
  previous:'manual_link:paired', undoToken:'synthetic-test-only'};
it('refuses to save an unlink without feedback', async()=>{
  const manager = {query:jest.fn()};
  await expect(appendLinkEvent(manager,{...sample,reason:''})).rejects.toThrow();
  expect(manager.query).not.toHaveBeenCalled();
});
(socketPath ? describe : describe.skip)('local-only history',()=>{
  let db:DataSource;
  beforeAll(async()=>{
    if (!/^\/tmp\/[\w.-]+\/mysqlTest\/test\.sock$/.test(socketPath)) throw Error('Disposable socket required');
    const opts = {type:'mysql' as const, username:'root',extra:{socketPath},synchronize:false};
    const bootstrap = await new DataSource({...opts,database:'mysql'}).initialize();
    try {
      const [row]=await bootstrap.query('SELECT @@skip_networking isolated, @@datadir dir');
      if (!row.isolated || row.dir !== socketPath.replace('test.sock','')) throw Error('Requires isolated server');
      await bootstrap.query('CREATE DATABASE IF NOT EXISTS link_history_test');
    } finally { await bootstrap.destroy(); }
    db = await new DataSource({...opts,database:'link_history_test'}).initialize();
    const ddl=readFileSync(join(__dirname,'../../../docs/features/link-history.sql'),'utf8');
    await db.query(ddl);
    await db.query(ddl);
    const feedback=readFileSync(join(__dirname,'../../../docs/features/recommendation-feedback.sql'),'utf8');
    await db.query(feedback);
    await db.query(feedback);
  });
  afterAll(async()=>{if(db?.isInitialized) await db.destroy();});
  beforeEach(async()=>{await db.query('DELETE FROM evidence_link_events');});
  const undo=(owner='Tenant',business='Biz',token=sample.undoToken)=>
    db.transaction(m=>lockUndo(m,owner,business,7,9,token));
  const blocked=(tx:number,doc:number,owner='Tenant')=>db.transaction(m=>hasUnresolvedUnlink(m,owner,tx,doc));
  it('a dismissal on another suggestion leaves the original unlink and undo available',async()=>{
    await db.transaction(m=>appendLinkEvent(m,sample));
    await db.transaction(m=>appendLinkEvent(m,{...sample,action:'dismiss',documentId:10,reason:'amount'}));
    expect(await blocked(7,10)).toBe(false);
    expect(await blocked(8,10)).toBe(false);
    expect(await undo()).toEqual({previous:sample.previous,reason:sample.reason});
    expect(await db.query("SELECT reason FROM evidence_link_events WHERE action='dismiss'")).toEqual([{reason:'amount'}]);
  });
  it('retains the original event and reason, restores only the latest scoped link, never stores raw labels or token',async()=>{
    await db.transaction(async m=>{
      await appendLinkEvent(m,{...sample,action:'manual',reason:'choice',note:null});
      await appendLinkEvent(m,sample);
    });
    const rows=await db.query('SELECT *,HEX(undo_hash) digest FROM evidence_link_events ORDER BY id');
    expect(rows).toHaveLength(2);
    expect(rows[0].action).toBe('manual');
    expect(rows[1]).toMatchObject({action:'unlink',reason:'supplier',note:'הערה',score:1200000});
    expect(rows[1].digest).toHaveLength(64);
    expect(JSON.stringify(rows)).not.toMatch(/Test merchant|Test supplier|synthetic-test-only/);
    expect(await blocked(7,99)).toBe(false);
    expect(await blocked(99,9)).toBe(false);
    expect(await blocked(7,9,'tenant')).toBe(false);
    await expect(undo('tenant')).rejects.toThrow();
    await expect(undo('Tenant','biz')).rejects.toThrow();
    await expect(undo('Tenant','Biz','bad')).rejects.toThrow();
    expect(await undo()).toEqual({previous:sample.previous,reason:'supplier'});
    await db.transaction(m=>appendLinkEvent(m,{...sample,action:'undo'}));
    await expect(undo()).rejects.toThrow();
    expect(await blocked(7,9)).toBe(false);
  });
  it.each([[7,44],[44,9]])('invalidates undo after either side changed %i %i',async(transactionId,documentId)=>{
    await db.transaction(async m=>{
      await appendLinkEvent(m,sample);
      await appendLinkEvent(m,{...sample,transactionId,documentId,action:'manual'});
    });
    await expect(undo()).rejects.toThrow();
    expect(await blocked(transactionId,documentId)).toBe(false);
    expect(await blocked(7,9)).toBe(true);
  });
  it('keeps the original pair blocked across two automatic replacements and further unlinks',async()=>{
    await db.transaction(m=>appendLinkEvent(m,sample));
    expect(await blocked(7,9)).toBe(true);
    expect(await blocked(7,10)).toBe(false);
    expect(await blocked(8,9)).toBe(false);
    for (const [transactionId,documentId] of [[7,10],[8,9]]) {
      const replacement={...sample,transactionId,documentId};
      await db.transaction(m=>appendLinkEvent(m,{...replacement,action:'auto'}));
      await expect(undo()).rejects.toThrow();
      expect(await blocked(7,9)).toBe(true);
      await db.transaction(m=>appendLinkEvent(m,replacement));
      expect(await blocked(transactionId,documentId)).toBe(true);
    }
    expect(await blocked(7,9)).toBe(true);
    expect(await blocked(8,10)).toBe(false);
    await db.transaction(m=>appendLinkEvent(m,{...sample,action:'manual'}));
    expect(await blocked(7,9)).toBe(false);
    expect(await blocked(7,10)).toBe(true);
    expect(await blocked(8,9)).toBe(true);
  });
  it('refuses expired requests and rolls back aborted corrections',async()=>{
    await db.transaction(m=>appendLinkEvent(m,sample));
    await db.query('UPDATE evidence_link_events SET created_at=CURRENT_TIMESTAMP(3)-INTERVAL 11 SECOND');
    await expect(undo()).rejects.toThrow();
    await expect(db.transaction(async m=>{
      await appendLinkEvent(m,{...sample,action:'manual'});
      throw Error('cancel');
    })).rejects.toThrow('cancel');
    expect(await blocked(7,9)).toBe(true);
    expect(await db.query('SELECT id FROM evidence_link_events')).toHaveLength(1);
  });
});
