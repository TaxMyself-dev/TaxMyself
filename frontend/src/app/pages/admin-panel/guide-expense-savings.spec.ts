import { calculateExpenseSavings, ExpenseSavingsInput } from './guide-expense-savings';
describe('Expense savings teaching model', () => {
  const base: ExpenseSavingsInput = {businessType:'authorized',expenses:1180,taxPercent:20,insurancePercent:18,vatEligible:true};
  it('separates recoverable VAT before computing profit-based savings', () => {
    const r = calculateExpenseSavings(base);
    expect(r.vat).toBeCloseTo(180,6); expect(r.deductible).toBeCloseTo(1000,6);
    expect(r.tax).toBeCloseTo(187.49132853,6); expect(r.insurance).toBeCloseTo(168.74219567,6);
    expect(r.total).toBeCloseTo(536.23352420,6); expect(r.cost).toBeCloseTo(643.76647580,6);
  });
  it('deducts only NI, excluding health, for each shortcut and preserves zero NI', () => {
    for (const [insurancePercent, ni] of [[0,0],[7.7,.0447],[12.09,.0692],[12.17,.07],[18,.1283]]) {
      const r = calculateExpenseSavings({...base, insurancePercent});
      expect(r.reduction + .52 * ni * r.reduction).toBeCloseTo(1000, 8);
      expect(r.tax).toBeCloseTo(.2 * r.reduction, 8);
      expect(r.insurance).toBeCloseTo(insurancePercent / 100 * r.reduction, 8);
    }
  });
  it('includes nonrecoverable VAT in exempt dealer costs', () => {
    const r = calculateExpenseSavings({...base,businessType:'exempt'});
    expect(r.vat).toBe(0); expect(r.deductible).toBe(1180); expect(r.total).toBeCloseTo(420.35555856,6);
  });
  it('does not credit VAT when the expense has no eligible input VAT', () => {
    expect(calculateExpenseSavings({...base,vatEligible:false}).vat).toBe(0);
  });
  it('allows zero liability without removing VAT entitlement', () => {
    const r = calculateExpenseSavings({...base,taxPercent:0,insurancePercent:0});
    expect(r.total).toBeCloseTo(180,6);
  });
  it('scales the adjusted basis within one marginal band', () => {
    const r = calculateExpenseSavings({...base,expenses:118000});
    expect(r.tax).toBeCloseTo(18749.13285261,6); expect(r.insurance).toBeCloseTo(16874.21956735,6);
    expect(r.vat).toBeCloseTo(18000,6);
  });
  it('handles zero and invalid values without negative or nonfinite results', () => {
    expect(calculateExpenseSavings({...base,expenses:0}).total).toBe(0);
    const r=calculateExpenseSavings({...base,expenses:-10,taxPercent:Infinity});
    expect(r.total).toBe(0); expect(r.savingsPercent).toBe(0);
  });
  it('keeps tax and VAT recognition independent, including zero recognition', () => {
    const r=calculateExpenseSavings({...base,items:[
      {amount:1180,taxRecognition:50,vatRecognition:50},
      {amount:1180,taxRecognition:0,vatRecognition:100},
      {amount:1180,taxRecognition:100,vatRecognition:0},
    ]});
    expect(r.expenses).toBe(3540); expect(r.vat).toBeCloseTo(270,6);
    expect(r.deductible).toBeCloseTo(1725,6); expect(r.tax).toBeCloseTo(345/1.066716,6);
    expect(r.insurance).toBeCloseTo(310.5/1.066716,6);
  });
  it('keeps total benefit no greater than expenditure across the supported range', () => {
    for(const expenses of [0,1180,200000]) {
      const r=calculateExpenseSavings({...base,expenses,taxPercent:99,insurancePercent:99});
      expect(r.total).toBeLessThanOrEqual(expenses); expect(r.cost).toBeGreaterThanOrEqual(0);
    }
  });
});
