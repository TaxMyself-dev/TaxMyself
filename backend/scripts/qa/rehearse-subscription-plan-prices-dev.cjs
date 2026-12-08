'use strict';
// Synthetic data lives only in a connection-scoped TEMPORARY TABLE in keepintax-dev.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {migrateRow,verifyState,LEGACY}=require('../unify-subscription-plan-prices.cjs');
const {PricingService}=require('../../src/billing/services/pricing.service.ts');
async function main(){
 const cfg=require('dotenv').parse(fs.readFileSync(path.join(__dirname,'../../.env')));
 if(cfg.DB_DATABASE!=='keepintax-dev')throw Error('REFUSED: dev only');
 const db=await require('mysql2/promise').createConnection({host:cfg.DB_HOST,port:Number(cfg.DB_PORT||3306),user:cfg.DB_USERNAME,password:cfg.DB_PASSWORD,database:'keepintax-dev',dateStrings:true,connectTimeout:15000});
 try{
  assert.equal((await db.query('SELECT DATABASE() db'))[0][0].db,'keepintax-dev');
  await db.query(`CREATE TEMPORARY TABLE plan_prices_rehearsal (
   id INT PRIMARY KEY,plan_id INT NULL,status VARCHAR(20) NOT NULL,
   custom_monthly_price_agorot INT NULL,custom_monthly_price_including_vat_agorot INT NULL,
   custom_price_start_date DATE NULL,custom_price_end_date DATE NULL,custom_plan_prices JSON NULL,
   updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`);
  const fixtures=[
   [1,7,null,null,null,null,null], [2,7,5000,null,'2026-11-05','2026-12-31',null],
   [3,7,null,10003,null,null,null], [4,7,null,0,null,null,null],
   [5,7,1,null,'2026-01-01','2026-01-02',null],
   [6,7,null,null,null,null,JSON.stringify([{planId:7,amountIncludingVatAgorot:7999},{planId:8,amountIncludingVatAgorot:9999}])],
   [7,7,null,null,null,null,JSON.stringify([{planId:7,amountAgorot:5000,vatBasis:'EXCLUSIVE',startDate:null,endDate:null}])]
  ];
  for(const [id,plan,net,gross,start,end,prices] of fixtures)await db.execute("INSERT INTO plan_prices_rehearsal VALUES (?,?,'ACTIVE',?,?,?,?,?,'2026-01-01 00:00:00')",[id,plan,net,gross,start,end,prices]);
  const [before]=await db.query('SELECT * FROM plan_prices_rehearsal ORDER BY id');
  const expected=before.map(row=>({id:row.id,prices:migrateRow(row,new Set([7,8]))}));
  for(const row of expected)await db.execute('UPDATE plan_prices_rehearsal SET custom_plan_prices=?,updated_at=updated_at WHERE id=?',[JSON.stringify(row.prices),row.id]);
  const [after]=await db.query('SELECT * FROM plan_prices_rehearsal ORDER BY id');
  verifyState(before,after,expected);
  const pricing=new PricingService({}, {}, {}),plan={id:7,priceMonthlyAgorot:10000};
  let quotes=0;
  for(const row of before){
   const migrated=expected.find(x=>x.id===row.id).prices;
   const old=typeof row.custom_plan_prices==='string'?JSON.parse(row.custom_plan_prices):row.custom_plan_prices;
   for(const date of ['2025-12-31','2026-01-01','2026-01-02','2026-01-03','2026-11-04','2026-11-05','2026-12-31','2027-01-01']){
    const at=new Date(date+'T12:00:00Z');let originalNet=row.custom_monthly_price_agorot,originalGross=row.custom_monthly_price_including_vat_agorot;
    let start=row.custom_price_start_date,end=row.custom_price_end_date;
    if(old!=null){const found=old.find(p=>p.planId===7);originalNet=found?.vatBasis==='EXCLUSIVE'?found.amountAgorot:null;originalGross=found?(found.amountIncludingVatAgorot??(found.vatBasis==='INCLUSIVE'?found.amountAgorot:null)):null;start=found?.startDate;end=found?.endDate;}
    const active=(!start||date>=start)&&(!end||date<=end);
    const expectedTotal=active&&originalGross!=null?originalGross:pricing.calculateBillingAmounts(active&&originalNet!=null?originalNet:10000,at).amountIncludingVatAgorot;
    assert.equal(pricing.resolveMonthlyPrice(plan,{customPlanPrices:migrated},'EXEMPT',at).amountIncludingVatAgorot,expectedTotal);quotes++;
   }
  }
  await db.query('ALTER TABLE plan_prices_rehearsal '+LEGACY.map(c=>'DROP COLUMN `'+c+'`').join(', '));
  const [contracted]=await db.query('SELECT * FROM plan_prices_rehearsal ORDER BY id');
  verifyState(after,contracted,expected,LEGACY);
  assert((await db.query('SHOW COLUMNS FROM plan_prices_rehearsal'))[0].every(c=>!LEGACY.includes(c.Field)));
  console.log(JSON.stringify({database:'keepintax-dev',temporaryTableOnly:true,syntheticRows:fixtures.length,quotesCompared:quotes,unrelatedFieldsUnchanged:true,legacyColumnsRemoved:true,verified:true}));
 }finally{await db.end();}
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
