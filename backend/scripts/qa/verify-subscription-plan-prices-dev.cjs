'use strict';
// Independent read-only comparison against the previously committed pricing resolver.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const Module=require('node:module');
const {readBackup,verifyState,LEGACY}=require('../unify-subscription-plan-prices.cjs');
const {PricingService}=require('../../src/billing/services/pricing.service.ts');
async function main(){
 const file=process.argv[2];if(!file)throw Error('Backup path required');
 const root=path.resolve(__dirname,'../..'),cfg=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
 if(cfg.DB_DATABASE!=='keepintax-dev')throw Error('REFUSED: dev only');
 const saved=readBackup(file,'keepintax-dev');
 const source=execFileSync('git',['show','00e7569d:backend/src/billing/domain/subscription-pricing.ts'],{cwd:root,encoding:'utf8'});
 const compiled=require('typescript').transpileModule(source,{compilerOptions:{target:require('typescript').ScriptTarget.ES2021,module:require('typescript').ModuleKind.CommonJS,experimentalDecorators:true}}).outputText;
 const filename=path.join(root,'src/billing/domain/legacy-verification.js');
 const legacyModule=new Module(filename,module);legacyModule.filename=filename;legacyModule.paths=Module._nodeModulePaths(path.dirname(filename));legacyModule._compile(compiled,filename);
 const oldResolver=legacyModule.exports.resolveSubscriptionBase;
 const db=await require('mysql2/promise').createConnection({host:cfg.DB_HOST,port:Number(cfg.DB_PORT||3306),user:cfg.DB_USERNAME,password:cfg.DB_PASSWORD,database:'keepintax-dev',dateStrings:true,connectTimeout:15000});
 try{
  const [rows]=await db.query('SELECT * FROM subscription ORDER BY id');
  verifyState(saved.rows,rows,saved.expected,LEGACY);
  const [plans]=await db.query('SELECT id,price_monthly_agorot AS priceMonthlyAgorot,licensed_dealer_price_monthly_agorot AS licensedDealerPriceMonthlyAgorot FROM subscription_plan');
  const pricing=new PricingService({}, {}, {});
  const camel=row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k.replace(/_([a-z])/g,(_,c)=>c.toUpperCase()),k==='custom_plan_prices'&&typeof v==='string'?JSON.parse(v):v]));
  let quotes=0,withPlan=0;
  for(const row of rows){
   const old=camel(saved.rows.find(x=>x.id===row.id)),next=camel(row),plan=plans.find(p=>p.id===row.plan_id);
   if(!plan){assert.equal((next.customPlanPrices??[]).length,0);continue;}withPlan++;
   for(const businessType of ['EXEMPT','LICENSED'])for(const day of ['2026-01-01','2026-12-03','2026-12-31','2027-01-01']){
    const at=new Date(day+'T12:00:00Z'),base=pricing.resolveEffectivePlanPrice(plan,businessType);
    const original=oldResolver(plan.id,base,old,day);
    const amounts='customTotalAgorot' in original?pricing.splitBillingTotal(original.customTotalAgorot,at):pricing.calculateBillingAmounts(original.source==='CUSTOM'?original.baseAmountAgorot:pricing.applySubscriptionDiscount(original.baseAmountAgorot,old,day).finalAmountAgorot,at);
    const actual=pricing.resolveMonthlyPrice(plan,next,businessType,at);
    assert.equal(actual.source,original.source);for(const key of ['amountBeforeVatAgorot','amountIncludingVatAgorot','vatRate','vatAmountAgorot'])assert.equal(actual[key],amounts[key]);quotes++;
   }
  }
  console.log(JSON.stringify({database:'keepintax-dev',readOnly:true,baseline:'00e7569d',rowsCompared:rows.length,subscriptionsWithPlan:withPlan,quotesCompared:quotes,unrelatedFieldsUnchanged:true,priceDifferences:0,verified:true}));
 }finally{await db.end();}
}
main().catch(e=>{console.error(e.code||'Independent comparison failed');process.exitCode=1;});
