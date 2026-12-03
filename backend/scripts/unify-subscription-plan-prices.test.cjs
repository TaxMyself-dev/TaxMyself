const {test}=require('node:test');
const assert=require('node:assert/strict');
const {canonicalPrices,migrateRow,verifyState}=require('./unify-subscription-plan-prices.cjs');
const base={id:1,plan_id:7,custom_monthly_price_agorot:null,custom_monthly_price_including_vat_agorot:null,custom_price_start_date:null,custom_price_end_date:null};
const price={planId:7,amountAgorot:5000,vatBasis:'EXCLUSIVE',startDate:'2026-01-01',endDate:'2026-12-31'};
test('preserves exact net agorot, basis and inclusive dates on the current plan',()=>{
 assert.deepEqual(migrateRow({...base,custom_monthly_price_agorot:5000,custom_price_start_date:price.startDate,custom_price_end_date:price.endDate},new Set([7])),[price]);
});
test('preserves gross zero, without truthy fallback to catalog',()=>assert.deepEqual(migrateRow({...base,custom_monthly_price_including_vat_agorot:0},new Set([7])),[{...price,amountAgorot:0,vatBasis:'INCLUSIVE',startDate:null,endDate:null}]));
test('no override becomes an empty list',()=>assert.deepEqual(migrateRow(base,new Set()),[]));
test('normalizes the first feature JSON representation without repricing',()=>assert.deepEqual(canonicalPrices('[{"planId":7,"amountIncludingVatAgorot":7900}]'),[{planId:7,amountAgorot:7900,vatBasis:'INCLUSIVE',startDate:null,endDate:null}]));
test('canonical values are stable on repeated conversion',()=>assert.deepEqual(canonicalPrices(canonicalPrices([price])),[price]));
for(const [name,patch] of [
 ['unassigned legacy price',{plan_id:null,custom_monthly_price_agorot:1}],
 ['both old bases',{custom_monthly_price_agorot:1,custom_monthly_price_including_vat_agorot:1}],
 ['conflicting representations',{custom_monthly_price_agorot:1,custom_plan_prices:[price]}],
 ['orphan dates',{custom_price_end_date:'2026-12-31'}],
 ['duplicate plans',{custom_plan_prices:[price,price]}],
 ['invalid date',{custom_plan_prices:[{...price,startDate:'2026-02-31'}]}],
 ['reversed dates',{custom_plan_prices:[{...price,startDate:'2027-01-01'}]}],
 ['invalid basis',{custom_plan_prices:[{...price,vatBasis:'OTHER'}]}],
 ['fractional agorot',{custom_plan_prices:[{...price,amountAgorot:0.5}]}],
 ['negative price',{custom_plan_prices:[{...price,amountAgorot:-1}]}],
 ['excessive price',{custom_plan_prices:[{...price,amountAgorot:100000001}]}],
 ['missing plan',{custom_plan_prices:[{...price,planId:8}]}],
 ])test('fails closed: '+name,()=>assert.throws(()=>migrateRow({...base,...patch},new Set([7]))));
test('verification checks every unrelated field and exact canonical content',()=>{
 const before=[{...base,status:'ACTIVE',updated_at:'2026-01-01'}],expected=[{id:1,prices:[]}],after=[{...before[0],custom_plan_prices:[]}];
 verifyState(before,after,expected);
 assert.throws(()=>verifyState(before,[{...after[0],status:'CANCELED'}],expected));
 assert.throws(()=>verifyState(before,[{...after[0],custom_plan_prices:[price]}],expected));
});

test('repeating backfill accepts only the exact migrated legacy terms',()=>assert.deepEqual(migrateRow({...base,custom_monthly_price_agorot:5000,custom_price_start_date:price.startDate,custom_price_end_date:price.endDate,custom_plan_prices:[price]},new Set([7])),[price]));

test('public failure output omits assertion diffs containing private records',()=>{
 const {publicFailure}=require('./unify-subscription-plan-prices.cjs');
 assert.equal(publicFailure({message:'Unrelated subscription data changed\nprivate-record-value'}),'Unrelated subscription data changed');
 assert(!publicFailure({message:'unexpected private-record-value'}).includes('private-record-value'));
});
