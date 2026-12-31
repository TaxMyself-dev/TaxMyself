import { confirmCurrency } from './confirm-currency';
import { manualReviewDraft } from './manual-review-draft';

const row = {
  supplier: 'Test Shop',
  currency: 'ILS',
  currency_source: 'inferred',
  date: '2026-03-21',
  amount: 118,
};
const job: any = {
  owner: 'owner',
  business: 'biz',
  provider: 'openai',
  purpose: 'DOCUMENT',
  claim_id: 7,
  state: 'BLOCKED',
  error_code: 'INVALID_AI_RESPONSE',
};
const result: any = {
  technicalCode: 'DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED',
  ilsCandidate: row,
  invoices: null,
  rawResponse: JSON.stringify({
    decision: 'accounting',
    invoices: [{ ...row, document_type: 'invoice', currency: null }],
  }),
};
const tx = {
  merchantName: 'Test Shop',
  currency: 'ILS',
  userId: 'owner',
  businessNumber: 'biz',
};
function mockDb(matches: any[]) {
  const find = jest.fn().mockResolvedValue(matches);
  return { find, db: { getRepository: () => ({ find }) } as any };
}
it('requires a unique owner-scoped corroboration and records provenance', async () => {
  const { db, find } = mockDb([tx]);
  const approved = await confirmCurrency(db, job, result);
  expect(approved.invoices[0]).toMatchObject({
    ...row,
    currency_evidence: 'issuer_vat_and_transaction',
  });
  expect(JSON.parse(approved.rawResponse).invoices[0].currency_source).toBe(
    'inferred',
  );
  expect(result.invoices).toBeNull();
  const filters = find.mock.calls[0][0].where;
  expect(filters[0]).toMatchObject({
    userId: 'owner',
    businessNumber: 'biz',
    amount: -118,
    purchaseDate: new Date(2026, 2, 21),
  });
  expect(filters[1]).toMatchObject({
    userId: 'owner',
    businessNumber: 'biz',
    amount: -118,
    transactionDate: new Date(2026, 2, 21),
  });
});
it.each(
  [
    [],
    [tx, tx],
    ...[
      { merchantName: 'Unrelated' },
      { currency: 'EUR' },
      { originalCurrency: 'USD' },
      { originalAmount: 117 },
      { businessNumber: 'other' },
      { userId: 'other' },
      { isLocked: true },
      { privateOverride: true },
      { confirmed: true },
      { installmentNumber: 2 },
    ].map((change) => [{ ...tx, ...change }]),
  ].map((matches) => ({ matches })),
)(
  'keeps missing, conflicting, or ambiguous evidence out of matching %j',
  async ({ matches }) => {
    const { db } = mockDb(matches);
    expect(await confirmCurrency(db, job, result)).toBe(result);
  },
);
it('suggests without silently selecting a currency in manual review', () => {
  expect(manualReviewDraft({ ...job, result_json: result }, 7)).toMatchObject({
    suggestedCurrency: 'ILS',
    currency: null,
  });
  expect(
    manualReviewDraft(
      {
        ...job,
        context_json: { originalPdfResult: result },
        result_json: { invoices: null, decisionReason: 'unreadable' },
      },
      7,
    ),
  ).toMatchObject({ supplier: 'Test Shop', currency: null });
});
