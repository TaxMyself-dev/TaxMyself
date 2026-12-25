import { onboardingDemoKey } from '../demo-data/onboarding/access';
import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessProprietorRole } from '../enum';
import { Bill } from '../transactions/bill.entity';

type Registration = {
  businessNumber: string;
  businessName: string | null;
  proprietorRole?: BusinessProprietorRole | null;
};
type Purpose = Exclude<Bill['usageType'], 'unknown'>;

// Only persisted purposes identify setup accounts. Never infer a purpose from a name.
export function accountPlan(directory: Registration[], bills: Bill[], firstName?: string, owner?: string) {
  const demo = onboardingDemoKey(owner);
  const primary = directory.find(b => b.proprietorRole === BusinessProprietorRole.PRIMARY) ?? directory[0];
  const targets: { usageType: Purpose; businessNumber: string; name: string }[] = [];
  for (const { businessNumber, businessName } of directory) {
    const name = businessName?.trim() || businessNumber;
    if (demo !== 'exempt') targets.push({ usageType: 'business', businessNumber, name });
    targets.push({ usageType: 'mixed', businessNumber, name: 'חשבון מעורב ' + name });
  }
  if (!demo) targets.push({ usageType: 'home', businessNumber: primary.businessNumber,
    name: firstName?.trim() ? 'הבית של ' + firstName.trim() : 'הבית שלי' });

  const owned = new Set(directory.map(b => b.businessNumber));
  const reserved = new Set(bills.filter(b => b.usageType === 'unknown' || !owned.has(b.businessNumber))
    .map(b => b.billName.trim().toLowerCase()));
  return targets.map(({ usageType, businessNumber, name }) => {
    const candidates = bills.filter(b => b.usageType === usageType &&
      (usageType === 'home' ? owned.has(b.businessNumber) : b.businessNumber === businessNumber));
    // Retain an existing home even when it was originally created for the spouse.
    const existing = candidates.find(b => b.businessNumber === businessNumber) ?? candidates[0];
    const duplicates = candidates.filter(b => b.id !== existing?.id);
    let billName = name.slice(0, 255);
    for (let i = 1; reserved.has(billName.toLowerCase()); i++) {
      const suffix = ' · ' + businessNumber + (i === 1 ? '' : ' · ' + i);
      billName = name.slice(0, 255 - suffix.length) + suffix;
    }
    reserved.add(billName.toLowerCase());
    return { usageType, businessNumber: existing?.businessNumber ?? businessNumber, billName,
      existing, duplicates, needed: !existing || existing.billName !== billName || !!duplicates.length };
  });
}

// Caller holds the owner lock shared with source assignment and bank prefetch.
export async function prepareAccounts(manager: EntityManager, owner: string, directory: Registration[], firstName?: string) {
  const repo = manager.getRepository(Bill);
  const bills = await repo.find({ where: { userId: owner }, order: { id: 'ASC' } });
  for (const target of accountPlan(directory, bills, firstName, owner)) {
    const { usageType, businessNumber, billName, existing, duplicates } = target;
    if (!existing) {
      await repo.save(repo.create({ userId: owner, usageType, businessNumber, billName }));
      continue;
    }
    if (!target.needed) continue;
    if (duplicates.length) {
      const ids = [existing.id, ...duplicates.map(b => b.id)];
      // Merchant rules apply to a whole bill. Combining their source sets could
      // silently broaden a rule. Leave the transaction untouched for review.
      const rules = await manager.query(
        'SELECT id FROM classified_transactions WHERE userId=? AND billId IN (?) LIMIT 1 FOR UPDATE',
        [owner, ids],
      );
      if (rules.length) throw new ConflictException('קיימים חשבונות כפולים עם כללי סיווג. יש לבדוק אותם לפני האיחוד.');
      const extra = ids.slice(1);
      await manager.query('UPDATE source SET billId=? WHERE userId=? AND billId IN (?)', [existing.id, owner, extra]);
      // Preserve saved classifications and historical business attribution.
      await manager.query('UPDATE slim_transactions SET billId=? WHERE userId=? AND billId IN (?)',
        [existing.id, owner, extra]);
      await manager.query(
        `UPDATE full_transactions_cache c LEFT JOIN slim_transactions s
           ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId
         SET c.billId=?, c.billName=?, c.businessNumber=CASE
           WHEN s.classificationType IS NULL AND c.confirmed=false AND c.isLocked=false AND (c.category IS NULL OR c.category='')
           THEN ? ELSE c.businessNumber END
         WHERE c.userId=? AND c.billId IN (?)`,
        [existing.id, billName, businessNumber, owner, extra],
      );
      await manager.query('DELETE FROM bill WHERE userId=? AND id IN (?)', [owner, extra]);
    }
    if (existing.billName !== billName) {
      await repo.update({ id: existing.id, userId: owner }, { billName });
      await manager.query('UPDATE full_transactions_cache SET billName=? WHERE userId=? AND billId=?',
        [billName, owner, existing.id]);
    }
  }
}
