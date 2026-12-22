import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';


// Bundle the same TypeScript imports the guide and the landing widgets use.
const {outputFiles} = buildSync({
  stdin: { contents: [
    "export * from './shared/calculators/annual';",
    "export * from './pages/admin-panel/guide-expense-savings';",
    "export * from './pages/admin-panel/guide-national-insurance';",
  ].join('\n'), resolveDir: fileURLToPath(new URL('../../frontend/src/app/',import.meta.url)) },
  format:'esm', bundle:true,write:false,
});
const { annualInsurance, studyFund, pension, calculateExpenseSavings, calculateGuideInsurance } =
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
assert.equal(calculateExpenseSavings({businessType:'authorized',expenses:1180,taxPercent:20,insurancePercent:18,vatEligible:true}).total,560);
console.log('Shared calculator checks passed');
