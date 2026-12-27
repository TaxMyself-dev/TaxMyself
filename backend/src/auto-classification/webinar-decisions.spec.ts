import { SYSTEM_SUB_CATEGORIES } from '../bookkeeping/catalog.seed';
import scenarios = require('../demo-data/onboarding/webinar.json');
import { webinarDecision } from './webinar-decisions';
import { businessPurchases, familyPurchases } from './webinar-audit.fixture';
import { classificationWindow, classificationDateSql } from './classification-window';

const catalog = SYSTEM_SUB_CATEGORIES.map((c, i) => ({
  id: i + 1, name: c.name, category: { name: c.category }, isPrivate: !!c.isPrivate, approvalStatus: 'APPROVED',
  account: c.isPrivate ? undefined : { isActive: true, reportScope: 'pnl' },
}));
const cache = (row: typeof scenarios[number]['transactions'][number]) => ({
  id: 1, externalTransactionId: row.id, merchantName: row.merchant,
  paymentIdentifier: row.source, currency: 'ILS', amount: row.amount,
});

describe('webinar synthetic decisions', () => {
  it('keeps all three imported club payments private and rejects unrelated labels', () => {
    for (const id of ['TA1-25', 'TA2-25', 'TA3-25']) {
      const entry = cache(scenarios[1].transactions.find(r => r.id === id)!);
      expect(entry).toMatchObject({merchantName:'גלי הכרמל – מועדון ספורט',amount:-159});
      const classify = (merchantName:string) => webinarDecision('licensed', {...entry,merchantName}, catalog);
      const current = classify(entry.merchantName);
      expect(current.result).toBeDefined();
      expect(classify('פיט פלוס – כרמל')).toEqual(current);
      expect(classify('מועדון ספורט')).toEqual(current);
      expect(classify('פיט פלוס')).toMatchObject({needsClarification:true});
    }
  });
  it.each(['exempt', 'licensed'] as const)('accounts for every expense and answer for %s', key => {
    const rows = scenarios[key === 'exempt' ? 0 : 1].transactions.filter(row => row.amount < 0);
    const fees = rows.filter(row => row.category === 'עמלות');
    expect(fees).toHaveLength(3);
    const bank = catalog.filter(c => c.category.name === 'בנק, אשראי ותנועות' && c.name === 'עמלות ודמי כרטיס');
    expect(bank).toHaveLength(1);
    for (const fee of fees) {
      expect(webinarDecision(key, cache(fee), catalog).result.decision.classification.subCategoryId).toBe(bank[0].id);
      expect(webinarDecision(key, cache(fee), catalog.filter(c => c !== bank[0])).needsClarification).toBe(true);
    }
    const fuel = rows.filter(row => row.merchant === 'פז');
    expect(fuel).toHaveLength(6);
    for (const month of ['09', '10', '11']) {
      const fills = fuel.filter(row => row.date.slice(5, 7) === month);
      expect(fills).toHaveLength(2);
      for (const fill of fills) {
        const decision = webinarDecision(key, cache(fill), catalog).result.decision;
        expect(catalog.find(c => c.id === decision.classification.subCategoryId)?.name).toBe('דלק');
        expect(decision.purpose).toBe('business');
        expect(fill.account).toBe('מעורב');
        expect(fill.source).toBe(key === 'exempt' ? '9412' : '9423');
        expect(fill.document).toBeTruthy();
      }
    }
    const counts = { manual: 0, question: 0, automatic: 0 };
    for (const row of rows) {
      const item = cache(row);
      const result = webinarDecision(key, item, catalog);
      if (row.classification === 'ידני') {
        expect(result.needsClarification).toBe(true);
        counts.manual++;
        continue;
      }
      if (row.answer) {
        counts.question++;
        expect(result.result?.decision.purpose).toBe('clarify');
        expect(webinarDecision(key, item, catalog, 'אולי לבית וגם לעסק').needsClarification).toBe(true);
        expect(webinarDecision(key, item, catalog, 'לא יודע').needsClarification).toBe(true);
        expect(webinarDecision(key, item, catalog, 'פרטי').result?.decision.purpose).toBe('private');
        expect(webinarDecision(key, item, catalog, 'לעסק').result?.decision.purpose).toBe('business');
      } else counts.automatic++;
      const saved = webinarDecision(key, item, catalog, row.answer);
      expect([row.id, saved.result?.decision.purpose]).toEqual([row.id, row.kind === 'פרטי' ? 'private' : 'business']);
      expect(saved.result?.decision.classification?.status).toBe('selected');
      const expected = Object.entries(row.kind === 'פרטי' ? familyPurchases : businessPurchases)
        .find(([, merchants]) => merchants.includes(row.merchant))?.[0];
      expect([row.id, catalog.find(c => c.id === saved.result?.decision.classification?.subCategoryId)?.name])
        .toEqual([row.id, expected]);
    }
    expect(counts).toEqual(key === 'exempt'
      ? { manual: 0, question: 8, automatic: 112 }
      : { manual: 0, question: 9, automatic: 162 });
  });

  it('gives Amit eight distinct questions including both KSP payments, with no manual fallback', () => {
    const decisions = scenarios[0].transactions.filter(row => row.amount < 0)
      .map(row => webinarDecision('exempt', cache(row), catalog));
    expect(decisions.some(d => d.needsClarification)).toBe(false);
    const questions = decisions.map(d => d.result?.decision).filter(d => d?.purpose === 'clarify');
    expect(questions).toHaveLength(8);
    expect(new Set(questions.map(d => d.question?.trim()).filter(Boolean)).size).toBe(8);
    expect(questions.filter(d => d.question.includes('KSP'))).toHaveLength(2);
  });

  it.each([false, true])('gives Tamar nine answerable bank questions with Max=%s', includeMax => {
    const rows = scenarios[1].transactions.filter(row => row.amount < 0 && (includeMax || row.source !== '9423'));
    expect(rows).toHaveLength(includeMax ? 172 : 58);
    const decisions = rows.map(row => webinarDecision('licensed', cache(row), catalog).result?.decision);
    const questions = decisions.filter(d => d?.purpose === 'clarify');
    expect(questions).toHaveLength(9);
    expect(new Set(questions.map(d => d.question?.trim()).filter(Boolean)).size).toBe(9);
    const business = rows.filter((_, i) => decisions[i]?.purpose === 'business');
    expect(business).toHaveLength(includeMax ? 55 : 40);
    expect(business.reduce((sum, t) => sum - Math.round(t.amount * 100), 0))
      .toBe((includeMax ? 2779819 : 2425414) + 300000);
  });

  it('classifies only explicitly dismissed webinar questions as private miscellaneous', () => {
    const music = scenarios[1].transactions.filter(t => t.merchant === 'Spotify Premium');
    const other = catalog.find(c => c.name === 'שונות');
    const asked = music.filter(t => t.classification === 'שאלת הבהרה');
    expect(asked).toHaveLength(2);
    for (const row of asked) {
      for (const answer of ['לא מעניין', 'זה לא רלוונטי.', 'לא רלבנטי לעסק', 'לא רלוונטי לעסק!']) {
        expect(webinarDecision('licensed', cache(row), catalog, answer).result?.decision)
          .toMatchObject({ purpose: 'private', classification: { subCategoryId: other.id } });
      }
      expect(webinarDecision('licensed', cache(row), catalog, 'לא רלוונטי לבית, זה לעסק').needsClarification).toBe(true);
      expect(webinarDecision('licensed', cache(row), [], 'לא מעניין').needsClarification).toBe(true);
    }
    const september = music.find(t => t.id === 'TA1-26');
    expect(webinarDecision('licensed', cache(september), catalog).result?.decision.classification.subCategoryId)
      .toBe(catalog.find(c => c.name === 'שירותי סטרימינג').id);
  });

  it.each(['exempt', 'licensed'] as const)('accepts only the exact previous merchant for an imported %s payment', key => {
    const profile = scenarios[key === 'exempt' ? 0 : 1];
    const row = profile.transactions.find(t => t.id === (key === 'exempt' ? 'AV1-10' : 'TA1-11'))!;
    const current = webinarDecision(key, cache(row), catalog);
    expect(current.result?.decision.purpose).toBe('business');
    const previous = { ...cache(row), merchantName: 'חשמל בבית' };
    expect(webinarDecision(key, previous, catalog)).toEqual(current);
    for (const patch of [{ merchantName: 'מים בבית' }, { merchantName: 'חשמל בבית ' },
      { merchantName: 'unknown' }, { amount: -1 }, { paymentIdentifier: 'other' }, { currency: 'USD' }]) {
      expect(webinarDecision(key, { ...previous, ...patch }, catalog).needsClarification).toBe(true);
    }
  });

  it('routes missing catalog, other owner, unknown row or changed purchase to clarification', () => {
    const row = cache(scenarios[0].transactions[0]);
    expect(webinarDecision('exempt', row, []).needsClarification).toBe(true);
    expect(webinarDecision('licensed', row, catalog).needsClarification).toBe(true);
    for (const patch of [{ amount: -10 }, { merchantName: 'changed' }, { externalTransactionId: 'unknown' },
      { paymentIdentifier: 'other' }, { currency: 'USD' }])
      expect(webinarDecision('exempt', { ...row, ...patch }, catalog).needsClarification).toBe(true);
  });

  it('covers the three complete months pinned at reset, including year and leap boundaries', () => {
    expect(classificationWindow({ webinarMonth: '2026-12' })).toEqual({ from: '2026-09-01', to: '2026-11-30' });
    expect(classificationWindow({ webinarMonth: '2027-01' })).toEqual({ from: '2026-10-01', to: '2026-12-31' });
    expect(classificationDateSql({ webinarMonth: '2024-03' })).toContain('2024-02-29');
    expect(() => classificationDateSql({ webinarMonth: 'wrong' })).toThrow();
  });
});
