import { AgentDocumentsService } from './agent-documents.service';
import { DocumentDraftsService } from '../documents/document-drafts.service';
import { AgentDocumentOperation } from './agent-document-operation.entity';
import { DocumentDraft } from '../documents/document-draft.entity';
import { ClientsService } from '../clients/clients.service';
import { Clients } from '../clients/clients.entity';
import { BusinessType, DocumentType } from '../enum';
const user: any = {
  actorFirebaseId: 'u',
  firebaseId: 'u',
  isDelegatedAccess: false,
  isAdminImpersonation: false,
};
const input = (): any => ({
  businessNumber: 'b',
  docType: DocumentType.RECEIPT,
  operationId: 'operation',
  docData: {
    recipientName: 'Test',
    docDate: '2026-11-26',
    currency: 'ILS',
    sendEmailToRecipient: false,
  },
  linesData: [{ description: 'service', unitQuantity: 1, sum: 100 }],
  paymentData: [
    { paymentMethod: 'CASH', paymentSum: 100, paymentDate: '2026-11-26' },
  ],
});
function setup() {
  let rows: any[] = [];
  let clients: any[] = [];
  let ledger = new Map();
  const match = (row: any, where: any) =>
    Object.entries(where).every(([k, v]) => row[k] === v);
  const repo: any = {
    create: (x: any) => x,
    findOne: jest.fn(async ({ where }) => rows.find((r) => match(r, where))),
    save: jest.fn(async (x) => {
      if (!x.id) {
        x.id = rows.length + 1;
        rows.push(x);
      }
      return x;
    }),
  };
  const clientRepo: any = {
    save: jest.fn(async x => x),
    create: (x: any) => x,
    findOne: jest.fn(async ({ where }) => clients.find((r) => match(r, where))),
    insert: jest.fn(async (x) => {
      x.clientRowId = clients.length + 1;
      clients.push(x);
      return { identifiers: [{ clientRowId: x.clientRowId }] };
    }),
  };
  const manager: any = {
    getRepository: (e: any) => (e === DocumentDraft ? repo : clientRepo),
    insert: jest.fn(async (e, x) => {
      if (ledger.has(x.id)) throw { code: 'ER_DUP_ENTRY' };
      ledger.set(x.id, x);
    }),
    update: jest.fn(async (e, w, x) => ledger.set(w.id, { id: w.id, ...x })),
  };
  const data: any = {
    getRepository: (e: any) =>
      e === AgentDocumentOperation
        ? { findOne: async ({ where }) => ledger.get(where.id) }
        : e === Clients
        ? clientRepo
        : { findOne: async () => null },
    transaction: jest.fn(async (fn) => {
      const old = JSON.stringify([rows, clients, [...ledger]]);
      try {
        return await fn(manager);
      } catch (e) {
        const saved = JSON.parse(old);
        rows = saved[0];
        clients = saved[1];
        ledger = new Map(saved[2]);
        throw e;
      }
    }),
  };
  const domain: any = {
    assertAiAccess: jest.fn(),
    assertAccessStillHolds: jest.fn(),
    resolveBusiness: jest.fn(async () => ({
      business: { businessNumber: 'b', businessType: BusinessType.LICENSED },
    })),
  };
  const billing: any = { hasModuleAccess: jest.fn(async () => true) };
  const drafts = new DocumentDraftsService(
    repo,
    { getBusinessByNumber: async () => ({ businessNumber: 'b' }) } as any,
    data,
  );
  const service = new AgentDocumentsService(
    domain,
    data,
    billing,
    drafts,
    new ClientsService(clientRepo, { findOneBy: async ({ businessNumber }) => ({ businessNumber }) } as any),
  );
  return {
    service,
    repo,
    clientRepo,
    data,
    domain,
    billing,
    rows: () => rows,
    clients: () => clients,
    ledger: () => ledger,
  };
}
describe('agent document and customer actions', () => {
  it('preparation is read-only and saves a draft through existing service with no official effects', async () => {
    const s = setup();
    expect((await s.service.prepare(user, input())).readyForReview).toBe(true);
    expect(s.data.transaction).not.toHaveBeenCalled();
    const saved = await s.service.save(user, input());
    expect(saved).toMatchObject({
      status: 'saved',
      issued: false,
      draftId: 1,
      version: 1,
    });
    expect(s.rows()[0]).toMatchObject({
      source: 'AGENT',
      createdBy: 'u',
      status: 'ACTIVE',
      documentId: null,
    });
  });
  it('replay returns same draft and changed operation payload is rejected', async () => {
    const s = setup();
    const first = await s.service.save(user, input());
    expect(await s.service.save(user, input())).toEqual(first);
    expect(s.rows()).toHaveLength(1);
    await expect(
      s.service.save(user, {
        ...input(),
        docData: { ...input().docData, recipientName: 'changed' },
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('blocks incomplete save unless explicitly allowed and never allows invalid data', async () => {
    const s = setup();
    const partial = { ...input(), paymentData: [] };
    expect((await s.service.save(user, partial)).status).toBe('needs_details');
    expect(s.rows()).toHaveLength(0);
    expect(
      (await s.service.save(user, { ...partial, allowIncomplete: true }))
        .status,
    ).toBe('saved');
    expect(
      (
        await s.service.save(user, {
          ...input(),
          operationId: 'bad',
          allowIncomplete: true,
          docData: { ...input().docData, docDate: 'wrong' },
        })
      ).status,
    ).toBe('needs_details');
  });
  it('updates exact draft version and rolls back receipt on stale or consumed draft', async () => {
    const s = setup();
    await s.service.save(user, input());
    expect(
      (
        await s.service.save(user, {
          ...input(),
          operationId: 'edit',
          draftId: 1,
          version: 1,
        })
      ).version,
    ).toBe(2);
    await expect(
      s.service.save(user, {
        ...input(),
        operationId: 'stale',
        draftId: 1,
        version: 1,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(s.ledger().size).toBe(2);
    s.rows()[0].status = 'CONSUMED';
    await expect(
      s.service.save(user, {
        ...input(),
        operationId: 'consumed',
        draftId: 1,
        version: 2,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('rejects malformed update identities instead of creating a new draft', async () => {
    const s = setup();
    for (const ids of [
      { draftId: 0, version: 1 },
      { draftId: 1 },
      { version: 1 },
    ])
      await expect(
        s.service.save(user, { ...input(), ...ids }),
      ).rejects.toMatchObject({ status: 400 });
    expect(s.rows()).toHaveLength(0);
  });
  it('rejects a customer owned by someone else and missing module/write access', async () => {
    const s = setup();
    await expect(
      s.service.prepare(user, { ...input(), clientRowId: 99 }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.service.save({ ...user, actorFirebaseId: 'delegate' }, input()),
    ).rejects.toMatchObject({ status: 403 });
    s.billing.hasModuleAccess.mockResolvedValue(false);
    await expect(s.service.save(user, input())).rejects.toMatchObject({
      status: 403,
    });
    expect(s.rows()).toHaveLength(0);
  });
  it('creates a customer in the resolved business and safely replays its operation', async () => {
    const s = setup();
    const req = {
      name: 'New',
      email: 'test@example.com',
      operationId: 'customer',
    };
    const created = await s.service.createClient(user, req);
    expect(created).toMatchObject({ status: 'created', clientRowId: 1 });
    expect(await s.service.createClient(user, req)).toEqual(created);
    expect(s.clients()).toHaveLength(1);
    expect(s.clients()[0]).toMatchObject({ businessNumber: 'b' });
    await expect(
      s.service.createClient(user, { ...req, operationId: 'duplicate' }),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('does not save invalid phone/email and rechecks revoked access before mutations', async () => {
    const s = setup();
    await expect(
      s.service.createClient(user, {
        name: 'N',
        phone: 'bad',
        operationId: 'x',
      }),
    ).rejects.toMatchObject({ status: 400 });
    s.domain.assertAccessStillHolds.mockRejectedValue(
      new Error('ACCESS_REVOKED'),
    );
    await expect(s.service.save(user, input())).rejects.toThrow(
      'ACCESS_REVOKED',
    );
    expect(s.rows()).toHaveLength(0);
  });
});

describe('customer updates', () => {
  async function existing() {const s=setup(); await s.service.createClient(user,{name:'Customer',phone:'0521234567',operationId:'create'}); return s;}
  const patch=()=>({clientRowId:1,changes:{email:'new@example.com'},expected:{email:''},operationId:'update'});
  it('patches a permanent contact, preserves other fields and replays without applying twice',async()=>{
    const s=await existing(); const saved=await s.service.updateClient(user,patch());
    expect(saved).toMatchObject({status:'updated',clientRowId:1,name:'Customer',phone:'0521234567',email:'new@example.com'});
    expect(await s.service.updateClient(user,patch())).toEqual(saved);
    expect(s.clientRepo.save).toHaveBeenCalledTimes(1);
    expect(s.domain.resolveBusiness).toHaveBeenCalled();
    await expect(s.service.updateClient(user,{...patch(),changes:{email:'other@example.com'}})).rejects.toMatchObject({status:409});
  });
  it('blocks updates and draft use of a customer from another business of the same owner', async () => {
    const s = await existing();
    expect(s.clients()[0]).toMatchObject({ businessNumber: 'b', clientRowId: 1 });
    s.domain.resolveBusiness.mockResolvedValue({
      business: { businessNumber: 'other', businessType: BusinessType.LICENSED },
    });

    await expect(
      s.service.updateClient(user, { ...patch(), businessNumber: 'other' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      s.service.prepare(user, { ...input(), businessNumber: 'other', clientRowId: 1 }),
    ).rejects.toMatchObject({ status: 403 });
    expect(s.clientRepo.save).not.toHaveBeenCalled();
    expect(s.rows()).toHaveLength(0);
  });
  it('rejects stale contact values, foreign ownership and duplicate names',async()=>{
    const s=await existing();
    await expect(s.service.updateClient(user,{...patch(),expected:{email:'old@example.com'}})).rejects.toMatchObject({status:409});
    await expect(s.service.updateClient({...user,firebaseId:'other'},patch())).rejects.toMatchObject({status:403});
    await s.service.createClient(user,{name:'Taken',operationId:'create2'});
    await expect(s.service.updateClient(user,{clientRowId:1,changes:{name:'Taken'},expected:{name:'Customer'},operationId:'rename'})).rejects.toMatchObject({status:409});
    expect(s.clientRepo.save).not.toHaveBeenCalled();
  });
  it.each([{email:'bad'},{phone:'bad'},{name:''},{userId:'other'},{}])('rejects invalid patch %j',async changes=>{
    const s=await existing(); await expect(s.service.updateClient(user,{...patch(),changes,expected:Object.fromEntries(Object.keys(changes).map(k=>[k,'']))})).rejects.toMatchObject({status:400});
    expect(s.clientRepo.save).not.toHaveBeenCalled();
  });
  it('allows explicit clearing and requires fresh write access',async()=>{
    const s=await existing(); await s.service.updateClient(user,{clientRowId:1,changes:{phone:''},expected:{phone:'0521234567'},operationId:'clear'});
    expect(s.clients()[0].phone).toBe('');
    await expect(s.service.updateClient({...user,actorFirebaseId:'delegate'},patch())).rejects.toMatchObject({status:403});
    s.billing.hasModuleAccess.mockResolvedValue(false);
    await expect(s.service.updateClient(user,patch())).rejects.toMatchObject({status:403});
  });
});
