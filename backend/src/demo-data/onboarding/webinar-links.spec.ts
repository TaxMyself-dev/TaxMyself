import { fileKey, webinarLinks } from './webinar-links';
import { webinar } from './webinar-scenario';

describe('webinar merchant compatibility', () => {
  it.each(['licensed', 'exempt'] as const)('links only the old and current names for the same %s fixture', async fixture_key => {
    const root = { fixture_key, owner_uid: 'demo', business_number: 'biz', generation: 1 } as any;
    const entry = webinar(root).documents.find(d => d.supplier === 'חברת החשמל לישראל')!;
    const previous = 'חשמל בבית';
    async function candidates(merchantName: string, supplier: string) {
      const find = jest.fn()
        .mockResolvedValueOnce([{ id: 1, invoiceNumber: entry.fixtureId, driveFileId: fileKey(root, entry.fixtureId),
          supplier, amount: entry.amount }])
        .mockResolvedValueOnce([{ externalTransactionId: entry.paymentFixtureId, merchantName, amount: -entry.amount }])
        .mockResolvedValueOnce([]);
      return (await webinarLinks({ find } as any, root, 1)).documents[0].candidates;
    }
    expect(await candidates(previous, entry.supplier)).toHaveLength(1);
    expect(await candidates(entry.supplier, previous)).toHaveLength(1);
    expect(await candidates(previous, previous)).toHaveLength(1);
    expect(await candidates('מים בבית', entry.supplier)).toHaveLength(0);
    expect(await candidates(previous, 'unknown')).toHaveLength(0);
  });
});
