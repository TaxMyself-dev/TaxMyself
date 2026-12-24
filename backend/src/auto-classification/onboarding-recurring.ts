import { createHash } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { hasDebitCardEvidence } from '../transactions/card-charge';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { windowRuleKey } from './window-rules';

export function onboardingRuleGroupKey(row: Pick<FullTransactionCache, 'billId' | 'merchantName' | 'note'>) {
  return hasDebitCardEvidence(row.merchantName, row.note) ? null : windowRuleKey(row);
}

/** Hold database-scoped claims without holding an open SQL transaction during inference. */
export class OnboardingRuleClaims {
  private runner?: QueryRunner;
  private readonly held = new Map<string, string>();

  constructor(
    private readonly db: Pick<DataSource, 'createQueryRunner'>,
    private readonly database: string,
    private readonly owner: string,
    private readonly borrowedRunner?: QueryRunner,
  ) {
    this.runner = borrowedRunner;
  }

  async claim(key: string): Promise<'new' | 'waited' | 'busy'> {
    const lock = 'kt:onboarding-rule:' +
      createHash('sha256').update(JSON.stringify([this.database, this.owner, key])).digest('hex').slice(0, 44);
    if (!this.runner) {
      this.runner = this.db.createQueryRunner();
      await this.runner.connect();
    }
    const acquire = async (seconds: number) =>
      Number((await this.runner!.query('SELECT GET_LOCK(?,?) AS acquired', [lock, seconds]))[0]?.acquired) === 1;
    if (await acquire(0)) {
      this.held.set(key, lock);
      return 'new';
    }
    if (!await acquire(120)) return 'busy';
    this.held.set(key, lock);
    return 'waited';
  }

  async assertHeld(key: string) {
    const lock = this.held.get(key);
    if (!lock || Number((await this.runner!.query(
      'SELECT IS_USED_LOCK(?)=CONNECTION_ID() AS acquired', [lock],
    ))[0]?.acquired) !== 1) throw Error('ONBOARDING_RULE_CLAIM_LOST');
  }

  async release(key: string) {
    const lock = this.held.get(key);
    if (!lock) return;
    await this.runner!.query('SELECT RELEASE_LOCK(?)', [lock]);
    this.held.delete(key);
  }

  async close() {
    if (!this.runner) return;
    try {
      for (const key of this.held.keys()) await this.release(key);
    } finally {
      if (!this.borrowedRunner) await this.runner.release();
    }
  }
}
