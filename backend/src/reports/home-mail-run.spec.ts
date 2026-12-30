import { parseHomeMailRunIds, readHomeMailRun } from './home-mail-run';

const ownedId = '11111111-1111-1111-1111-111111111111';
const otherId = '22222222-2222-2222-2222-222222222222';

it('lists only documents from requested owner runs in the selected business', async () => {
  const query = jest.fn().mockResolvedValueOnce([{ id: ownedId, pull: 'COMPLETE', processing: 'COMPLETE' }])
    .mockResolvedValueOnce([
      { importId: 9, documentId: 11, name: 'חשבונית', amount: '118', currency: 'ILS', matched: 1, workState: 'AWAITING_APPROVAL' },
      { importId: 8, documentId: 12, name: 'קבלה', amount: '20', currency: 'ILS', matched: 0, workState: 'AWAITING_APPROVAL' },
    ]);
  await expect(readHomeMailRun({ query } as any, 'owner', 12, 'biz', [ownedId, otherId])).resolves.toMatchObject({
    ids: [ownedId], active: false, attention: false,
    documents: [{ id: 11, amount: 118, state: 'matched' }, { id: 12, amount: 20, state: 'unmatched' }],
  });
  expect(query.mock.calls[0][1]).toEqual(['owner', ownedId, otherId]);
  expect(query.mock.calls[1][0]).toContain('d.user_id=?');
  expect(query.mock.calls[1][0]).toContain("d.status='attached' AND d.matched_transaction_id=s.id");
  expect(query.mock.calls[1][0]).toContain('partner.user_id=d.user_id AND partner.business_number=d.business_number');
  expect(query.mock.calls[1][0]).toContain('partner.paired_with_document_id=d.id');
  expect(query.mock.calls[1][0]).toContain('s.matched_document_id=partner.id AND partner.matched_transaction_id=s.id');
  expect(query.mock.calls[1][1]).toEqual([12, 'owner', 'biz', ownedId, ownedId]);
});

it('returns the file and actual stage before any extracted document exists', async () => {
  const query = jest.fn().mockResolvedValueOnce([{ id: ownedId, pull: 'RUNNING', processing: 'RUNNING' }])
    .mockResolvedValueOnce([
      { importId: 9, documentId: null, subIndex: null, name: 'חשבונית.pdf', hasFile: 1, workState: 'AI_QUEUED', analysisState: 'READY' },
      { importId: 8, documentId: null, subIndex: null, name: 'קבלה.pdf', hasFile: 1, workState: 'AI_QUEUED', analysisState: 'IN_FLIGHT' },
      { importId: 7, documentId: 10, subIndex: 0, name: 'ספק', hasFile: 1, workState: 'MOVE_PROCESSED' },
      { importId: 6, documentId: null, subIndex: null, name: 'שגיאה', hasFile: 0, workState: 'AI_QUEUED', analysisState: 'BLOCKED' },
    ]);
  await expect(readHomeMailRun({ query } as any, 'owner', 12, 'biz', [ownedId])).resolves.toMatchObject({
    active: true, documents: [
      { key: '9:0', importId: 9, id: null, hasFile: true, state: 'processing', stage: 'queued' },
      { key: '8:0', id: null, hasFile: true, state: 'processing', stage: 'analyzing' },
      { key: '7:0', id: 10, state: 'processing', stage: 'matching' },
      { key: '6:0', id: null, hasFile: false, state: 'attention' },
    ],
  });
});

it('rejects an invalid run identifier', () => {
  expect(parseHomeMailRunIds(ownedId + ',' + ownedId)).toEqual([ownedId]);
  expect(() => parseHomeMailRunIds(ownedId + ',foreign')).toThrow();
});

it('distinguishes unresolved analysis from a valid unlinked document and respects later decisions', async () => {
  const pending = { workState: 'AWAITING_APPROVAL', decision: 'UNCERTAIN', documentStatus: 'pending_review' };
  const query = jest.fn().mockResolvedValueOnce([{ id: ownedId, pull: 'COMPLETE', processing: 'COMPLETE' }])
    .mockResolvedValueOnce([
      { ...pending, documentId: 1 },
      { ...pending, documentId: 2, decision: 'ACCOUNTING' },
      { ...pending, documentId: 3, documentStatus: 'approved' },
      { ...pending, documentId: 4, matched: 1 },
    ]);
  const run = await readHomeMailRun({ query } as any, 'owner', 12, 'biz', [ownedId]);
  expect(query.mock.calls[1][0]).toContain('i.email_decision AS decision');
  expect(run).toMatchObject({ attention: false, active: false, documents: [
    { id: 1, state: 'attention' }, { id: 2, state: 'unmatched' },
    { id: 3, state: 'unmatched' }, { id: 4, state: 'matched' },
  ] });
});
