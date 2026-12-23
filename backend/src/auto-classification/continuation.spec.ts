import { overview, queueAnswers, saveDraft, version } from './continuation';
import {
  AutoClassificationService,
  autoIdentity,
} from './auto-classification.service';

describe('home continuation', () => {
  const row = (id: string, values: any = {}) => ({
    id,
    state: 'waiting',
    label: 'clarification',
    eligible: 1,
    updated: new Date(0),
    merchant: 'Shop',
    account: 'card',
    amount: -40,
    currency: 'ILS',
    date: '2026-12-01',
    externalId: 'tx' + id,
    reason: 'unknown',
    question: 'מה נקנה?',
    progress: null,
    ...values,
  });
  function fixture(rows: any[]) {
    const query = jest.fn(async (sql: string, values: any[]) => {
      if (sql.startsWith('SELECT')) {
        expect(values.slice(0, 2)).toEqual(['owner', 'biz']);
        expect(sql).toContain('i.owner_uid=? AND i.business_number=?');
        expect(sql).toContain('t.id IS NULL');
        return rows.filter(
          (r) => values.length === 2 || values.slice(2).includes(r.id),
        );
      }
      if (sql.startsWith('UPDATE agent_auto_items')) {
        const current = rows.find((r) => r.id === values[values.length - 1]);
        current.progress = JSON.parse(values[0]);
        if (sql.includes("state='pending'")) current.state = 'pending';
      }
      return { affectedRows: 1 };
    });
    return { query } as any;
  }
  it('resumes on the saved question without enqueueing, rejects stale drafts and hides text in summaries', async () => {
    const a = row('1'),
      b = row('2'),
      db = fixture([a, b]);
    const change = {
      id: a.id,
      version: version(a),
      draft: 'ציוד',
      cursor: b.id,
    };
    const saved = await saveDraft(db, 'owner', 'biz', change);
    expect(saved.version).toBe(version(a));
    expect(a.state).toBe('waiting');
    expect(overview([a, b], true)).toMatchObject({
      count: 2,
      drafts: 1,
      cursor: '2',
    });
    expect(JSON.stringify(overview([a, b], false))).not.toContain('ציוד');
    await expectAsyncConflict(
      saveDraft(db, 'owner', 'biz', { ...change, draft: 'stale' }),
    );
    expect(
      db.query.mock.calls.some(([sql]) => sql.includes('next_scan_at')),
    ).toBe(false);
  });
  async function expectAsyncConflict(promise: Promise<unknown>) {
    await expect(promise).rejects.toMatchObject({ status: 409 });
  }
  it('queues selected drafts once, excluding manual edits, skips and new questions', async () => {
    const a = row('1', { progress: { draft: 'עסק' } }),
      b = row('2', { eligible: 0 }),
      c = row('3');
    const db = fixture([a, b, c]);
    const body = {
      items: [a, b].map((r) => ({ id: r.id, version: version(r) })),
    };
    const result = await queueAnswers(db, 'owner', 'biz', body);
    expect(result).toMatchObject({ queued: 1, skipped: 1 });
    expect(a.progress.previous).toContain('עסק');
    expect(c.state).toBe('waiting');
    expect(overview([a, b, c], false).batch.pending).toBe(1);
    await expectAsyncConflict(queueAnswers(db, 'owner', 'biz', body));
    a.state = 'classified';
    a.label = 'private';
    a.eligible = 0;
    expect(overview([a, b, c], false).batch).toMatchObject({
      pending: 0,
      private: 1,
    });
  });
  it('separates technical failures and retries without fabricating an answer', async () => {
    const item = row('1', { reason: 'בדיקת הסיווג לא הושלמה; לא הוצע סיווג' });
    expect(overview([item], true)).toMatchObject({ retryable: 1, count: 0 });
    await queueAnswers(fixture([item]), 'owner', 'biz', undefined, true);
    expect(item.state).toBe('pending');
  });
  it('links manual review separately and never queues it from clarification or retry', async () => {
    const item = row('1', { failureKind: 'manual', merchant: 'פיזבק טכנולו-י' });
    expect(overview([item], true)).toMatchObject({
      count: 0, retryable: 0, items: [],
      manualReview: [{ id: item.id, merchant: item.merchant }],
    });
    const db = fixture([item]);
    await expectAsyncConflict(queueAnswers(db, 'owner', 'biz', undefined, true));
    await expectAsyncConflict(queueAnswers(db, 'owner', 'biz', {
      items: [{ id: item.id, version: version(item) }],
    }));
    expect(item.state).toBe('waiting');
  });
  it('rejects oversized drafts and repeated ids before writes', async () => {
    const a = row('1'),
      db = fixture([a]),
      item = { id: a.id, version: version(a) };
    await expect(
      saveDraft(db, 'owner', 'biz', {
        ...item,
        draft: 'x'.repeat(1501),
        cursor: '1',
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      queueAnswers(db, 'owner', 'biz', { items: [item, item] }),
    ).rejects.toMatchObject({ status: 400 });
    expect(db.query).not.toHaveBeenCalled();
  });
  it('rejects delegated reads and impersonated writes before querying', async () => {
    const service = Object.create(AutoClassificationService.prototype);
    await expect(
      service.continuation(
        { ...autoIdentity('o'), isDelegatedAccess: true },
        'biz',
        true,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.changeContinuation(
        { ...autoIdentity('o'), isAdminImpersonation: true },
        'biz',
        'retry',
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});
