import scenarios = require('./webinar.json');
import { validateVatBreakdown } from '../../expenses/vat-breakdown';
import { webinar, webinarMonth, batch, completionDocuments, retiredReceipts } from './webinar-scenario';
import { webinarSources } from './registration.fixture';
describe('webinar date and input boundaries', () => {
  it('keeps the new November charge missing until explicit completion without changing earlier imports', () => {
    const payload = { webinarGeneration: 1, webinarMonth: '2026-12' };
    const root = { fixture_key: 'licensed', generation: 1, payload: JSON.stringify(payload) } as any;
    const old = webinar(root);
    const current = webinar({ ...root, payload: { ...payload, webinarAmountVersion: 2 } });
    expect(current.payments.slice(0, -1)).toEqual(old.payments);
    expect(current.documents).toEqual(old.documents);
    expect(current.payments[current.payments.length - 1]).toMatchObject({
      fixtureId: 'TA3-63', amount: -3000, transactionDate: '2026-11-28', paymentIdentifier: '99420001',
    });
    expect(current.documents.some(d => d.candidates.includes('TA3-63') || d.fixtureId === 'TAD55')).toBe(false);
    const receipts = completionDocuments(root, current.payments).filter(d => d.paymentFixtureId === 'TA3-63');
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      fixtureId: 'UPLOAD-TA3-63', amount: 3000, documentDate: '2026-11-28', supplier: 'אופק מדידות',
    });
    expect(retiredReceipts(root, current.payments).map(d => d.fixtureId)).toEqual(['TAD55']);
    expect(webinar({ ...root, generation: 2 }, '2026-12')).toEqual(current);
  });

  it('keeps distinct mobile and internet bills across all three months for each owner', () => {
    const providers = [
      ['סלקום ישראל בע״מ', 'פרטנר פייבר – אינטרנט'],
      ['פלאפון תקשורת בע״מ', 'בזק – אינטרנט Bfiber'],
    ];
    scenarios.forEach((profile, index) => {
      const bills = profile.transactions.filter(t => t.category === 'תקשורת');
      const [mobile, internet] = providers[index];
      expect(bills.filter(t => t.kind === 'פרטי').map(t => t.merchant)).toEqual(Array(3).fill(mobile));
      expect(bills.filter(t => t.kind === 'הוצאה עסקית').map(t => t.merchant)).toEqual(Array(3).fill(internet));
    });
  });

  it('bundles only Tamar’s business card with its bank account', () => {
    const sources = webinarSources('licensed');
    expect(sources.filter(s => s.includedWithAccount)).toEqual([
      expect.objectContaining({sourceName: '9421', sourceType: 'CREDIT_CARD', includedWithAccount: '99420001'}),
    ]);
    expect(sources.filter(s => s.sourceType === 'CREDIT_CARD' && !s.includedWithAccount)
      .map(s => s.sourceName)).toEqual(['9423']);
    expect(webinarSources('exempt').some(s => s.includedWithAccount)).toBe(false);
  });

  it.each(['licensed', 'exempt'] as const)(
    'projects only raw purchases for %s',
    (fixture_key) => {
      const root = {
        fixture_key,
        payload: { webinarGeneration: 1, webinarMonth: '2027-03', webinarAmountVersion: 2 },
        generation: 1,
      } as any;
      const f = webinar(root);
      const { transactions, documents } = scenarios[fixture_key === 'licensed' ? 1 : 0];
      const fractional = transactions.filter(t => !Number.isInteger(t.amount));
      expect(fractional.length).toBeGreaterThan(transactions.length / 2);
      expect(fractional.length).toBeLessThan(transactions.length);
      for (const t of fractional) {
        expect(Number(t.amount.toFixed(2))).toBe(t.amount);
        expect(t.amount.toString()).toMatch(/\.\d{2}$/);
      }
      expect(new Set(documents.map(d => d.id)).size).toBe(documents.length);
      const missing = fixture_key === 'licensed'
        ? ['TA3-15', 'TA3-17', 'TA3-19', 'TA3-63']
        : ['AV3-08', 'AV3-11', 'AV3-13'];
      const business = transactions.filter(t => t.kind === 'הוצאה עסקית');
      expect(business.filter(t => !t.document).map(t => t.id)).toEqual(missing);
      expect(business.filter(t => t.document)).toHaveLength(fixture_key === 'licensed' ? 51 : 39);
      for (const t of transactions) {
        const attached = documents.filter(d => d.target === t.id);
        const covered = t.kind === 'הוצאה עסקית' && !missing.includes(t.id);
        expect(attached.map(d => d.id)).toEqual(covered ? [t.document] : []);
        if (covered) expect(attached[0]).toMatchObject({
          supplier: t.merchant, amount: -t.amount, date: t.date, candidates: expect.arrayContaining([t.id]),
        });
        else expect(t.document).toBeNull();
        if (t.recurring.startsWith('חודשי')) {
          const series = transactions.filter(r => r.merchant === t.merchant);
          expect(series.map(r => r.date.slice(5,7)).sort()).toEqual(['09','10','11']);
          for (const r of series) {
            expect([r.source, r.category, r.kind, r.recurring]).toEqual([t.source, t.category, t.kind, t.recurring]);
            if (t.recurring === 'חודשי קבוע') expect(r.amount).toBe(t.amount);
          }
        }
      }
      for (const doc of documents) {
        if (!doc.target) expect(doc).toMatchObject({status: 'ללא תנועה', candidates: []});
        for (const id of doc.candidates) expect(transactions.find(t => t.id === id))
          .toMatchObject({merchant: doc.supplier, amount: -doc.amount, kind: 'הוצאה עסקית'});
      }
      expect(f.from).toBe('2026-12-01');
      expect(f.to).toBe('2027-02-28');
      expect(
        webinarMonth(
          { ...root, generation: 2 },
          new Date('2027-03-31T22:30:00Z'),
        ),
      ).toBe('2027-04');
      expect(new Set(f.payments.map((p) => p.fixtureId)).size).toBe(
        fixture_key === 'licensed' ? 187 : 132,
      );
      const sources = webinarSources(fixture_key).map(
        (s) => s.sourceName,
      );
      for (const p of f.payments) {
        expect(sources).toContain(p.paymentIdentifier);
        expect(p).not.toHaveProperty('category');
        expect(p).not.toHaveProperty('answer');
        expect(p.transactionDate >= f.from && p.transactionDate <= f.to).toBe(
          true,
        );
      }
      for (const d of f.documents) {
        if (fixture_key === 'licensed') {
          const { vat, amountBeforeVat, vatTaxableBase, vatExemptAmount } = d.breakdown!;
          expect(Math.round((Number(vat) + Number(amountBeforeVat)) * 100)).toBe(Math.round(d.amount * 100));
          validateVatBreakdown(d.amount, {
            documentVatAmount: Number(vat), vatTaxableBase: Number(vatTaxableBase),
            vatExemptAmount: Number(vatExemptAmount),
          });
          if (d.supplier === 'עמלת ניהול חשבון') expect(vat).toBe('0.00');
          else expect(Number(vat)).toBeGreaterThan(0);
        } else expect(d.breakdown).toBeNull();
        for (const id of d.candidates)
          expect(f.payments.find((p) => p.fixtureId === id)?.amount).toBe(
            -d.amount,
          );
        if (d.paymentFixtureId)
          expect(
            f.payments.find((p) => p.fixtureId === d.paymentFixtureId)
              ?.transactionDate,
          ).toBe(d.documentDate);
      }
    },
  );
  it('clamps terminal pages and rejects stale offsets', () => {
    expect(batch(16, 15).completed).toBe(16);
    expect(() => batch(12, 13)).toThrow();
  });
});
