import AdmZip = require('adm-zip');
import { HomeBetaController } from './home-beta.controller';
import { summarizeHome } from './home-beta.model';
import { buildHomeZip } from './home-beta.zip';
import { webinarZipDownload } from '../demo-data/onboarding/webinar-zip';
import { ONBOARDING_IDENTITIES } from '../demo-data/onboarding/access';
import { demoIntroduction, demoHomeMailRun } from './home-demo-run';
import { fileKey } from '../demo-data/onboarding/webinar-links';
import { webinar } from '../demo-data/onboarding/webinar-scenario';
import { DocumentsService } from '../documents/documents.service';
import { ExtractedDocument } from '../documents/extracted-document.entity';
import { User } from '../users/user.entity';
import { Business } from '../business/business.entity';
import { Bill } from '../transactions/bill.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';

describe('webinar expense completion', () => {
  const previous = process.env.DB_DATABASE;
  beforeAll(() => { process.env.DB_DATABASE = 'keepintax-dev'; });
  afterAll(() => {
    if (previous === undefined) delete process.env.DB_DATABASE;
    else process.env.DB_DATABASE = previous;
  });
  function scenario(key: 'exempt' | 'licensed' = 'licensed') {
    const identity = ONBOARDING_IDENTITIES[key];
    const uid = 'onboarding-demo-' + key + '-v1';
    const businessNumber = identity.id;
    const root = {
      id: 'owner:' + uid, owner_uid:uid, fixture_key:key, business_number:businessNumber, generation:4,
      payload:{syntheticOpenBanking:true,fixtureVersion:1,webinarMonth:'2026-12',webinarGeneration:4},
    };
    const user = {...identity, index:7, role:['REGULAR']};
    const business = {businessNumber,businessType:key.toUpperCase(),proprietorRole:'PRIMARY'};
    const request = {user:{firebaseId:uid,actorFirebaseId:uid},isAdminImpersonation:false};
    const id = key === 'licensed' ? 'TA3-15' : 'AV3-08';
    const p = webinar(root).payments.find(t => t.fixtureId === id);
    const slim:any = {id:51,businessNumber,isRecognized:true,category:'office',subCategory:'service'};
    const cache:any = {...p, externalTransactionId:id,billId:9,sourceRecordId:4,
      category:slim.category,subCategory:slim.subCategory,slim};
    const documents: ExtractedDocument[] = [];
    const snapshot = () => summarizeHome([cache],documents);
    const row = snapshot().rows[0];
    const manager = {
      query: async (sql:string) => sql === 'SELECT DATABASE() db' ? [{db:'keepintax-dev'}] : [root],
      findOne: async (entity:any) => {
        if (entity === User) return user;
        if (entity === Business) return business;
        if (entity === FullTransactionCache) return cache;
        if (entity === SlimTransaction) return slim;
        if (entity === Bill) return {businessNumber};
        if (entity === ExtractedDocument) return documents[0];
        return null;
      },
      find: async () => documents,
      create: (_entity:any, data:any) => data,
      save: jest.fn(async (_entity, data) => {
        documents.push({...data,id:33});
        return documents[0];
      }),
      update: jest.fn(async (_entity,_where,change) => {
        Object.assign(slim,change);
        return {affected:1};
      }),
    };
    const db:any = {query:async () => [{...root,...identity,...business, role:'REGULAR',db:'keepintax-dev'}],
      transaction:async (work:any) => {
      const before = documents.length;
      try { return await work(manager); }
      catch (e) { documents.length = before; throw e; }
    }};
    const ctx = {uid, owner:user, business, banking:true, expenses:true, represented:false};
    const controller = Object.assign(Object.create(HomeBetaController.prototype), {
      db, read:async () => ({ctx,result:{rows:[row],version:'snapshot'}}),
    });
    const body = {id,version:'snapshot',period:key === 'licensed' ? '2026-11' : '2026M11',business:businessNumber};
    const complete = () => controller.webinarEvidence(request,body);
    return {complete, request, manager, ctx, root, row, cache, slim, documents, snapshot, body, db, controller};
  }

  it.each(['exempt','licensed'] as const)('projects only the current %s onboarding batch into Home', async key => {
    const {ctx, request, db, root, manager, body} = scenario(key);
    const payload = {provider:'gmail', mailboxKey:'primary', origin:'onboarding', authorization:'verified',
      generation:root.generation, imported:'running', progress:{completed:4}, documents:[11,12,13,14]};
    const attempt = {...root,id:'attempt-4',payload:JSON.stringify(payload)};
    const query = manager.query;
    manager.query = jest.fn(async (sql:string, params?:unknown[]) => {
      if (sql.includes("record_kind='attempt'")) {
        expect(params).toEqual([ctx.uid,body.business,root.generation]);
        return [attempt];
      }
      if (sql.startsWith('UPDATE demo_connection_attempt')) {
        attempt.payload = params[0] as string;
        return [];
      }
      return query(sql);
    }) as any;
    const read = () => demoIntroduction(db,request as any,body.business);
    const current = await read();
    expect(current.session).toMatchObject({key:'attempt-4', business:body.business,
      startDate:'2026-09-01',endDate:'2026-11-30',state:'running',acknowledged:false});
    const docs = current.scenario.documents.slice(0,4).map((f,i) => ({id:11+i, supplier:f.supplier,
      amount:f.amount, currency:f.currency,driveFileId:fileKey(root,f.fixtureId)})) as any;
    const receipts = demoHomeMailRun(current,docs,[{documentIds:[11,12]}] as any);
    expect(receipts.documents.map(d=>d.state)).toEqual(['matched','matched','unmatched','unmatched',
      'processing','processing','processing','processing']);
    expect(receipts.documents[0]).toMatchObject({name:docs[0].supplier,id:11});
    expect(receipts.documents[4].id).toBeNull();
    const acknowledge = (key:string) => demoIntroduction(db,request as any,body.business,{key});
    await expect(acknowledge(attempt.id)).rejects.toThrow();
    attempt.payload = JSON.stringify({...payload,imported:'completed'});
    await expect(acknowledge('stale')).rejects.toThrow();
    await acknowledge(attempt.id);
    const done = await read();
    expect(done.session).toMatchObject({state:'completed',acknowledged:true});
    expect(demoHomeMailRun(done,docs,[]).documents).toHaveLength(4);
    for (const change of [{generation:3},{origin:'settings'},{imported:'not_started'}]) {
      attempt.payload = JSON.stringify({...payload,...change});
      expect(await read()).toBeNull();
    }
    await expect(demoIntroduction(db,request as any,'other')).rejects.toThrow();
  });

  it('displays imported club payments only for Tamar and keeps the original for actions', async () => {
    for (const profile of ['licensed', 'exempt', 'ordinary']) {
      const {ctx,request,controller,body,row} = scenario(profile === 'exempt' ? 'exempt' : 'licensed');
      if (profile === 'ordinary') request.user.firebaseId = ctx.uid = 'ordinary';
      // Skip the calculation catalog in this response, keeping the stored identity intact.
      ctx.business = {...ctx.business,businessType:''};
      const overview = async () => (await controller.overview(request,body.business,body.period)).rows[0];
      expect((await overview()).webinarReceipt).toBe(profile === 'ordinary' ? undefined : true);
      const original = 'פיט פלוס – כרמל';
      Object.assign(row,{id:'TA2-25',name:original,kind:'private'});
      const display = await overview();
      expect(display.id).toBe('TA2-25');
      expect(display.name).toBe(profile === 'licensed' ? 'גלי הכרמל – מועדון ספורט' : original);
      expect(display.statementName).toBe(profile === 'licensed' ? original : undefined);
      expect(row.name).toBe(original);
      Object.assign(row,{id:'TA2-26'});
      expect((await overview()).name).toBe(original);
    }
  });

  it.each(['exempt','licensed'] as const)('links one sample to %s and shows the same PDF in preview and ZIP', async key => {
    const {complete,request,manager,ctx,documents,snapshot,db,body} = scenario(key);
    expect(snapshot()).toMatchObject({missing:1,linked:0,documents:[]});
    await expect(complete()).resolves.toMatchObject({documentId:33});
    expect(snapshot()).toMatchObject({missing:0,linked:1});
    expect(documents[0]).toMatchObject({status:'pending_review',matchedTransactionId:51,userId:7,
      businessNumber:body.business,amount:key === 'licensed' ? '94.13' : '99.95'});
    await expect(complete()).rejects.toMatchObject({status:409});
    expect(manager.save).toHaveBeenCalledTimes(1);
    const drive = jest.fn();
    const files = Object.assign(Object.create(DocumentsService.prototype), {
      dataSource:db, userRepo:{findOne:async () => ctx.owner}, assertBusinessOwnership:async () => {},
      extractedDocRepo:{findOne:async () => documents[0]},googleDriveService:{downloadFile:drive},
    });
    const preview = await files.getExtractedDocumentFile(ctx.uid,body.business,33,request);
    expect(preview.buffer.subarray(0,5).toString()).toBe('%PDF-');
    const loader = await webinarZipDownload(db, request as any, body.business, documents);
    const entries = new AdmZip(await buildHomeZip(documents,loader)).getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].entryName).toContain('מסמכים משויכים/');
    expect(entries[0].getData().equals(preview.buffer)).toBe(true);
    await expect(files.getExtractedDocumentFile('other',body.business,33)).rejects.toMatchObject({status:403});
    expect(drive).not.toHaveBeenCalled();
  });

  it('rejects stale snapshots, foreign actors, businesses, sources and existing links before writing', async () => {
    for (const change of [
      (s:any) => s.body.version='stale', (s:any) => s.body.business='other', (s:any) => s.request.user.firebaseId='ordinary',
      (s:any) => s.request.isAdminImpersonation=true, (s:any) => s.ctx.represented=true, (s:any) => s.ctx.expenses=false,
      (s:any) => s.cache.paymentIdentifier='foreign', (s:any) => s.cache.transactionDate='2024-01-01',
      (s:any) => s.slim.matchedDocumentId=22, (s:any) => s.slim.isLocked=true,
      (s:any) => s.body.id=s.row.id='TA3-10',
    ]) {
      const s = scenario();
      change(s);
      await expect(s.complete()).rejects.toThrow();
      expect(s.manager.save).not.toHaveBeenCalled();
    }
  });

  it('serializes simultaneous confirmations on the demo owner and creates one document', async () => {
    const s = scenario();
    const transaction = s.db.transaction;
    const query = jest.spyOn(s.manager,'query');
    // Model the database's FOR UPDATE owner lock across competing snapshots.
    let released = Promise.resolve();
    s.db.transaction = (work:any) => {
      const result = released.then(() => transaction(work));
      released = result.then(() => {}, () => {});
      return result;
    };
    const attempts = await Promise.allSettled([s.complete(),s.complete()]);
    expect(query.mock.calls.filter(([sql]) => sql.includes('demo_connection_attempt') && sql.includes('FOR UPDATE'))).toHaveLength(2);
    expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(1);
    expect(s.documents).toHaveLength(1);
    expect(s.slim.matchedDocumentId).toBe(s.documents[0].id);
  });

  it('rolls back a sample if a competing link wins during the write', async () => {
    const s = scenario();
    s.manager.update.mockResolvedValueOnce({affected:0});
    await expect(s.complete()).rejects.toMatchObject({status:409});
    expect(s.manager.save).toHaveBeenCalledTimes(1);
    expect(s.snapshot()).toMatchObject({missing:1,linked:0,documents:[]});
  });
});
