import { webinar, webinarMonth, batch } from './webinar-scenario';
import { waitingOnboardingFixture } from './registration.fixture';
describe('webinar date and input boundaries', () => {
  it.each(['licensed', 'exempt'] as const)(
    'projects only raw purchases for %s',
    (fixture_key) => {
      const root = {
        fixture_key,
        payload: { webinarGeneration: 1, webinarMonth: '2027-03' },
        generation: 1,
      } as any;
      const f = webinar(root);
      expect(f.from).toBe('2026-12-01');
      expect(f.to).toBe('2027-02-28');
      expect(
        webinarMonth(
          { ...root, generation: 2 },
          new Date('2027-03-31T22:30:00Z'),
        ),
      ).toBe('2027-04');
      expect(new Set(f.payments.map((p) => p.fixtureId)).size).toBe(
        fixture_key === 'licensed' ? 183 : 126,
      );
      const sources = waitingOnboardingFixture(fixture_key).sources.map(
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
