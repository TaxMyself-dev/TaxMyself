import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ONBOARDING_IDENTITIES, verifiedDemoOwner } from '../demo-data/onboarding/access';
export function demoResetIdentity(owner: string, business: string) {
  if (process.env.DB_DATABASE !== 'keepintax-dev') return null;
  return Object.entries(ONBOARDING_IDENTITIES).find(([key, value]) => owner === `onboarding-demo-${key}-v1` && business === value.id)?.[1] || null;
}
/** Explicit caller consent, exact synthetic owner/business only; serialize with the worker. */
export async function resetDemoClassifications(db: DataSource, owner: string, business: string) {
  const identity = demoResetIdentity(owner, business);
  if (!identity) throw new ForbiddenException('DEMO_RESET_ONLY');
  const runner = db.createQueryRunner(); let locked = false;
  try {
    await runner.connect();
    locked = Number((await runner.query('SELECT GET_LOCK(?,0) acquired', ['keepintax:auto-classification:v1']))[0]?.acquired) === 1;
    if (!locked) throw new ConflictException('הסיווג עדיין מתבצע. אפשר לאפס לאחר סיומו.');
    await runner.startTransaction();
    await verifiedDemoOwner(runner, owner, business);
    const users = await runner.query('SELECT email,role FROM user WHERE firebaseId=? FOR UPDATE', [owner]);
    if (users.length !== 1 || users[0].email !== identity.email || users[0].role !== 'REGULAR') throw new ForbiddenException('DEMO_RESET_ONLY');
    const businesses = await runner.query('SELECT businessNumber FROM business WHERE firebaseId=? FOR UPDATE', [owner]);
    if (businesses.length !== 1 || businesses[0].businessNumber !== business) throw new ForbiddenException('DEMO_RESET_ONLY');
    const slim = await runner.query('SELECT * FROM slim_transactions WHERE userId=? FOR UPDATE', [owner]);
    const cache = await runner.query('SELECT * FROM full_transactions_cache WHERE userId=? FOR UPDATE', [owner]);
    const rules = await runner.query('SELECT id FROM classified_transactions WHERE userId=? FOR UPDATE', [owner]);
    if (rules.length || slim.some((r: any) => r.confirmed || r.isLocked || r.matched_document_id || r.isRejected || r.hasPhysicalDocument || r.reviewDisposition) || cache.some((r: any) => r.confirmed || r.isLocked)) throw new ConflictException('קיימים נתונים מוגנים; לא בוצע איפוס.');
    await runner.query('UPDATE agent_auto_preferences SET classification_started=false,version=version+1,scan_cursor=0,last_error=NULL WHERE owner_uid=?', [owner]);
    await runner.query('DELETE FROM agent_auto_items WHERE owner_uid=?', [owner]);
    await runner.query('DELETE FROM slim_transactions WHERE userId=?', [owner]);
    await runner.query("UPDATE full_transactions_cache SET category=NULL,subCategory=NULL,sub_category_id=NULL,classificationSource=NULL,classificationType=NULL,privateOverride=false,isRecognized=false,vatPercent=0,taxPercent=0,isEquipment=false,reductionPercent=0,vatReportingDate=NULL,annualReportingYear=NULL,reportScope='pnl' WHERE userId=?", [owner]);
    await runner.commitTransaction();
    return {reset:true, transactions:cache.length};
  } catch (error) { if (runner.isTransactionActive) await runner.rollbackTransaction(); throw error; }
  finally { if (locked) await runner.query('SELECT RELEASE_LOCK(?)', ['keepintax:auto-classification:v1']); await runner.release(); }
}
