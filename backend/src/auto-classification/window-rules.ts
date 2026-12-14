import { DataSource, In } from 'typeorm';
import { ClassifiedTransactions } from '../transactions/classified-transactions.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';

type RuleScope = Pick<FullTransactionCache, 'billId' | 'merchantName'>;
export const windowRuleKey = (row: RuleScope) =>
  JSON.stringify([row.billId, row.merchantName]);

/** Preparation only. Write-time reads must continue to use fresh, locked queries. */
export async function loadWindowRules(
  db: Pick<DataSource, 'query' | 'getRepository'>,
  owner: string,
  rows: readonly RuleScope[],
): Promise<Map<string, ClassifiedTransactions[]>> {
  if (rows.length > 300) throw Error('RULE_WINDOW_TOO_LARGE');
  const scopes = [...new Map(rows.map((r) => [windowRuleKey(r), r])).entries()];
  const result = new Map<string, ClassifiedTransactions[]>();
  // Keep the old per-scope 1001 sentinel, without a shared LIMIT starving scopes.
  // Membership is resolved by MySQL itself: do not approximate its collation in JS.
  for (let start = 0; start < scopes.length; start += 24) {
    const chunk = scopes.slice(start, start + 24);
    const params: unknown[] = [];
    const sql = chunk
      .map(([, row], index) => {
        params.push(owner);
        // TypeORM's existing find ignores a null billId; retain that edge behavior.
        const bill = row.billId == null ? '' : ' AND billId=?';
        if (row.billId != null) params.push(row.billId);
        params.push(row.merchantName);
        return (
          'SELECT ' +
          index +
          ' AS requestIndex, matched.id AS ruleId FROM ' +
          '(SELECT id FROM classified_transactions WHERE userId=?' +
          bill +
          ' AND transactionName=? LIMIT 1001) AS matched'
        );
      })
      .join(' UNION ALL ');
    const membership: { requestIndex: number; ruleId: number }[] =
      await db.query(sql, params);
    const ids = [...new Set(membership.map((m) => Number(m.ruleId)))];
    // Hydrate through the same repository as the old find: dates, decimal values
    // and booleans must keep their entity representation for snapshot fingerprints.
    const rules = ids.length
      ? await db.getRepository(ClassifiedTransactions).find({
          where: { userId: owner, id: In(ids) },
        })
      : [];
    const byId = new Map(rules.map((rule) => [rule.id, rule]));
    if (byId.size !== ids.length || rules.some((rule) => rule.userId !== owner))
      throw Error('RULES_CHANGED_DURING_PREPARATION');
    chunk.forEach(([key]) => result.set(key, []));
    for (const member of membership) {
      const scope = chunk[Number(member.requestIndex)];
      if (!scope) throw Error('INVALID_RULE_MEMBERSHIP');
      result.get(scope[0]).push(byId.get(Number(member.ruleId)));
    }
  }
  return result;
}
