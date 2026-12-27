import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';


// Bundle the same TypeScript imports the guide and the landing widgets use.
const {outputFiles} = buildSync({
  stdin: { contents: [
    "export * from './shared/calculators/expense-income';",
    "export * from './shared/calculators/annual';",
    "export * from './pages/admin-panel/guide-expense-savings';",
    "export * from './pages/admin-panel/guide-national-insurance';",
  ].join('\n'), resolveDir: fileURLToPath(new URL('../../frontend/src/app/',import.meta.url)) },
  format:'esm', bundle:true,write:false,
});
const { estimateByIncome, annualInsurance, studyFund, pension, calculateExpenseSavings, calculateGuideInsurance } =
  await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const annual = annualInsurance(60000,0,20);
assert.equal(annual.qualifies,true);
assert.equal(annual.base.toFixed(2),'58637.04');
assert.equal(annualInsurance(60000,0,10).qualifies,false);
assert.equal(annualInsurance(60000,120000,20).lowerBase,0);
assert.equal(annualInsurance(60000,622920,20).total,0);
assert.equal(annualInsurance(0,0,0).total,3192);
assert.equal(annualInsurance(0,0,0).minimumTopUp,3192);
assert.equal(annual.base,calculateGuideInsurance(5000,0,20).base*12);
assert.equal(studyFund(100000).deduction,4500);
assert.equal(studyFund(500000).deduction,13203);
assert.equal(pension(100000).target,16500);
assert.equal(pension(100000).creditBase,5500);
assert.equal(pension(500000).mandatory.toFixed(2),'14044.38');
const example = {businessType:'authorized',expenses:1180,taxPercent:20,insurancePercent:18,vatEligible:true};
assert.equal(calculateExpenseSavings(example).total.toFixed(2),'536.23');
assert.equal(calculateExpenseSavings({...example,insurancePercent:0}).total,380);
// Compare the marginal insurance savings against two profits in the same annual band.
for (const [profit,insurancePercent] of [[60000,7.7],[180000,18]]) {
  const before = annualInsurance(profit,0,20);
  const after = annualInsurance(profit-1000,0,20);
  const savings = calculateExpenseSavings({...example,insurancePercent});
  assert.ok(Math.abs(before.base-after.base-savings.reduction)<1e-6);
  assert.ok(Math.abs(before.total-after.total-savings.insurance)<0.13);
}
const income = { businessType:'authorized', expenses:1180, annualSalary:0, weeklyHours:10 };
const estimate = (annualProfit, overrides = {}) => estimateByIncome({...income, annualProfit, ...overrides});
const minimum = estimate(56400);
assert.equal(minimum.insurancePercent,12.09);
assert.equal(minimum.minimum,266);
assert.equal(minimum.insurance,0);
assert.equal(Math.round(minimum.total),280);
assert.equal(estimate(72000).minimum,null);
assert.equal(estimate(72000).insurance.toFixed(2),'120.90');
assert.equal(estimate(108000,{weeklyHours:25}).taxPercent,14);
assert.equal(estimate(108000,{weeklyHours:25,annualSalary:60000}).taxPercent,20);
assert.equal(estimate(56400,{weeklyHours:12}).insurancePercent,7.7);
assert.equal(estimate(56400,{businessType:'exempt'}).vat,0);
assert.equal(estimate(56400,{annualSalary:622920}).insurance,0);
// With salary, the same 1,000 deduction spans two equal portions at 20% and 14%.
assert.equal(estimate(56400,{annualSalary:64820}).tax,170);
console.log('Shared calculator checks passed');
