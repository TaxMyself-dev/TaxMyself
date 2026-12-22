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
  expect(query.mock.calls[1][1]).toEqual([12, 'owner', 'biz', ownedId, ownedId]);
});

it('rejects an invalid run identifier', () => {
  expect(parseHomeMailRunIds(ownedId + ',' + ownedId)).toEqual([ownedId]);
  expect(() => parseHomeMailRunIds(ownedId + ',foreign')).toThrow();
});
