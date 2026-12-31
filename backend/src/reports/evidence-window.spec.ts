import { assessEvidence, decideEvidence, evidenceRank } from './evidence-rank';

const invoice = { date: '2026-12-15', documentType: 'invoice', amount: 58.15, supplier: 'Ituran', currency: 'ILS' };
const charge = (delay: number, merchantName = 'איתוראן') => ({
  transactionDate: new Date(Date.UTC(2026, 11, 15 + delay)), amount: -58.15, currency: 'ILS', merchantName,
});

describe('document-relative calendar windows', () => {
  it.each(['invoice','receipt','invoice_receipt_pair','tax_invoice_receipt','insurance_policy','license_fee',null])
  ('%s uses the common symmetric window', documentType => {
    const before = 60, after = 60;
    const doc = { ...invoice, documentType };
    for (const delay of [before, -after]) expect(assessEvidence(doc, charge(delay))?.days).toBe(Math.abs(delay));
    for (const delay of [before + 1, -after - 1]) expect(assessEvidence(doc, charge(delay))).toBeNull();
  });
  it.each(['credit_invoice', 'contract', 'form_106', 'tax_form', 'unknown', 'other'])('excludes %s', documentType => {
    expect(assessEvidence({ ...invoice, documentType }, charge(0))).toBeNull();
  });
  it('uses the purchase for a first installment and rejects refunds, missing dates and bad inputs', () => {
    const first = { ...charge(90), originalAmount: 58.15, originalCurrency: 'ILS', installmentNumber: 1,
      installmentCount: 4, purchaseDate: charge(12).transactionDate, amount: -15 };
    expect(assessEvidence(invoice, first)).toMatchObject({ days: 12, auto: true });
    for (const change of [{ installmentNumber: 2 }, { purchaseDate: null }, { originalAmount: 58.14 },
      { originalCurrency: 'USD' }, { amount: 15 }]) {
      expect(assessEvidence(invoice, { ...first, ...change })).toBeNull();
    }
    for (const amount of [0, NaN, -58.15, Infinity]) expect(assessEvidence({ ...invoice, amount }, charge(0))).toBeNull();
    expect(assessEvidence(invoice, { ...charge(0), amount: 58.15 })).toBeNull();
    expect(assessEvidence({ ...invoice, date: 'bad' }, charge(0))).toBeNull();
  });
});

describe('confidence and competition', () => {
  it('ranks the later correct merchant ahead of immediate misleading candidates', () => {
    const best = assessEvidence(invoice, charge(13));
    const rivals = [assessEvidence(invoice, charge(1, 'תחנת דלק')),
      assessEvidence(invoice, { ...charge(0, 'חומרי בניין'), amount: -59 })];
    expect(decideEvidence(best, rivals)).toBe(true);
    expect(decideEvidence(rivals[0], [best])).toBe(false);
    expect(best.reason).toContain('הספק תואם');
  });
  it('checks phonetic hints manually, rejects distant amounts alone and requires exact cents past day 3', () => {
    const doc = { ...invoice, supplier: 'Bareket Tek' };
    const hint = assessEvidence(doc, charge(5, 'ברקת טק'));
    expect(hint.reason).toContain('דומה');
    expect(decideEvidence(hint, [])).toBe(false);
    expect(assessEvidence(doc, charge(4, 'other'))).toBeNull();
    expect(assessEvidence(invoice, { ...charge(3), amount: -59.15 })?.auto).toBe(true);
    expect(assessEvidence(invoice, { ...charge(4), amount: -58.14 })).toBeNull();
    expect(assessEvidence(invoice, { ...charge(0), amount: -59.16 })).toBeNull();
  });
  it('requires exact or learned names past 30 days, even for known bilingual brands', () => {
    for (const delay of [4, 7, 8, 30]) expect(assessEvidence(invoice, charge(delay))?.auto).toBe(true);
    expect(assessEvidence(invoice, charge(31))?.auto).toBe(false);
    expect(assessEvidence(invoice, charge(60, 'Ituran Ltd.'))?.auto).toBe(true);
    expect(assessEvidence(invoice, charge(60, 'billing'), () => 4)?.auto).toBe(true);
  });
  it('withholds ties, one-day margins, recurring charges and competing invoices despite a top score', () => {
    const best = assessEvidence(invoice, charge(-14));
    expect(decideEvidence(best, [assessEvidence(invoice, charge(17))])).toBe(false);
    expect(decideEvidence(best, [assessEvidence(invoice, charge(47, 'איתוראן הוראת קבע'))])).toBe(false);
    const otherDoc = { ...invoice, date: '2026-11-01' };
    expect(decideEvidence(best, [assessEvidence(otherDoc, charge(-14))])).toBe(false);
    const near = assessEvidence(invoice, charge(0));
    expect(decideEvidence(near, [near])).toBe(false);
    expect(decideEvidence(near, [assessEvidence(invoice, charge(1))])).toBe(false);
    expect(decideEvidence(near, [assessEvidence(invoice, charge(30))])).toBe(true);
  });
  it('accepts exact foreign source amounts, never a fee or a distant conversion estimate', () => {
    const doc = { ...invoice, currency: 'USD', ilsAmount: 58.15 };
    const foreign = { ...charge(12), originalCurrency: 'USD', originalAmount: 58.15 };
    expect(assessEvidence(doc, foreign)?.auto).toBe(true);
    expect(evidenceRank(doc, { ...foreign, originalAmount: 58.16 })).toBe(0);
    expect(evidenceRank(doc, { ...foreign, merchantName: 'עמלת עסקאות מט"ח בחו"ל' })).toBe(0);
    expect(evidenceRank(doc, charge(12))).toBe(0);
    expect(evidenceRank(doc, charge(3))).toBeGreaterThan(0);
  });
});

it('keeps a clear Ituran conflict for review while missing merchant data stays neutral', () => {
  const mismatch = assessEvidence(invoice, charge(0, 'חומרי בניין'));
  expect(mismatch).toMatchObject({auto:false});
  expect(mismatch.reason).toContain('סתירה');
  expect(assessEvidence(invoice, charge(0,'לא ידוע')).auto).toBe(true);
  expect(assessEvidence(invoice, charge(0,'Bezeq')).auto).toBe(false);
  expect(assessEvidence(invoice, charge(0,'Bezeq'),()=>4).auto).toBe(true);
  expect(assessEvidence({...invoice,supplier:'Unfamiliar Ltd'},charge(0,'סולק')).auto).toBe(true);
});

it('explains a conflict with learned identity separately from past rejections',()=>{
  const scorer=Object.assign(()=>0,{conflicts:()=>true,needsReview:()=>false});
  const result=assessEvidence(invoice,charge(0,'NS billing'),scorer);
  expect(result.auto).toBe(false);
  expect(result.reason).toContain('סתירה');
  expect(result.reason).not.toContain('תיקונים קודמים');
});
