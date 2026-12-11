import { PreviewCatalog } from './preview-catalog';
import { ApprovalStatus } from '../enum';
it('uses actual owner/business context and merged catalog; excludes rejected and returns canonical scoped data', async () => {
  const context = {
    businessNumber: '999410012',
    userId: 'owner',
    accountantIds: ['accountant'],
  };
  const contexts: any = { forUser: jest.fn(async () => context) };
  const base = {
    id: 11,
    categoryId: 2,
    name: 'ציוד',
    category: { name: 'עסק' },
    isPrivate: false,
    approvalStatus: ApprovalStatus.APPROVED,
    account: { isActive: true, reportScope: 'pnl' },
  };
  const catalog: any = {
    getMergedExpenseCatalog: jest.fn(async () => [
      base,
      { ...base, id: 12, approvalStatus: ApprovalStatus.REJECTED },
      { ...base, id: 13, account: null },
      { ...base, id: 14, isPrivate: true, account: null },
    ]),
  };
  const result = await new PreviewCatalog(catalog, contexts).read(
    'owner',
    '999410012',
  );
  expect(contexts.forUser).toHaveBeenCalledWith('owner', '999410012');
  expect(catalog.getMergedExpenseCatalog).toHaveBeenCalledWith(context);
  expect(result.map((r) => [r.subCategoryId, r.mappingStatus])).toEqual([
    [11, 'ready'],
    [13, 'missing_mapping'],
    [14, 'private'],
  ]);
  expect(result[0]).toEqual({
    revision: expect.stringMatching(/^[a-f0-9]{64}$/),
    subCategoryId: 11,
    categoryId: 2,
    categoryName: 'עסק',
    subCategoryName: 'ציוד',
    isPrivate: false,
    mappingStatus: 'ready',
    reportScope: 'pnl',
  });
});
