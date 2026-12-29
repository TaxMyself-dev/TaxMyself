import { readItems, overview, queueAnswers, saveDraft, version } from './continuation';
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
      if (sql.startsWith('SELECT version FROM agent_auto_preferences')) {
        expect(sql).toContain('classification_started=true FOR UPDATE');
        return [{ version: 1 }];
      }
      if (sql.startsWith('SELECT f.id FROM agent_onboarding_profiles')) return [{ id: 1 }];
      if (sql.startsWith('SELECT')) {
        expect(values.slice(0, 2)).toEqual(['owner', 'biz']);
        expect(sql).toContain('i.owner_uid=? AND i.business_number=?');
        expect(sql).toContain('t.id IS NULL');
        expect(sql).toContain('t.classificationType IS NOT NULL');
        const scoped = sql.includes('c.transactionDate >= ? AND c.transactionDate < DATE_ADD(?, INTERVAL 1 DAY)');
        const ids = values.slice(scoped ? 4 : 2);
        return rows.filter(r => (!scoped || (r.date >= values[2] && r.date <= values[3])) &&
          (!ids.length || ids.includes(r.id)));
      }
      if (sql.startsWith('UPDATE agent_auto_items')) {
        const current = rows.find((r) => r.id === values[values.length - 1]);
        current.progress = JSON.parse(values[0]);
        if (sql.includes("state='pending'")) {
          current.state = 'pending';
          current.answer = values[1];
        }
      }
      return { affectedRows: 1 };
    });
    return { query } as any;
  }
  it('scopes grouping, drafts, locked submission and retry to inclusive Home dates', async () => {
    const range = '2026-12-01/2026-12-31';
    const before = row('old', { date: '2026-11-30' });
    const current = row('current');
    const last = row('last', { date: '2026-12-31', failureKind: 'technical' });
    const after = row('next', { date: '2027-01-01', failureKind: 'technical' });
    const db = fixture([before, current, last, after]);
    const scoped = await readItems(db, 'owner', 'biz', undefined, range);
    expect(scoped.map(item => item.id)).toEqual(['current', 'last']);
    expect(overview(scoped, false)).toMatchObject({ count: 1, retryable: 1 });
    const change = { id: current.id, cursor: current.id, draft: 'ארנונה', version: version(current) };
    const saved = await saveDraft(db, 'owner', 'biz', change, range);
    await queueAnswers(db, 'owner', 'biz', { items: [{ id: current.id, version: saved.version }] }, false, undefined, range);
    await queueAnswers(db, 'owner', 'biz', undefined, true, undefined, range);
    expect([before, current, last, after].map(r => r.state)).toEqual(['waiting', 'pending', 'pending', 'waiting']);
    expect(db.query.mock.calls.filter(([sql]) => sql.includes('FROM agent_auto_items i'))
      .every(([, args]) => args[2] === '2026-12-01' && args[3] === '2026-12-31')).toBe(true);
  });
  it.each(['2026-02-30/2026-03-01', '2026-03-01/2026-02-01', '', '2026-01-01'])(
    'rejects invalid Home range %s', async range => {
      await expect(readItems(fixture([]), 'owner', 'biz', undefined, range)).rejects.toThrow('Invalid continuation');
    });
  it('resumes on the saved question without enqueueing, rejects stale drafts and hides text in summaries', async () => {
    const a = row('1'),
      b = row('2', { merchant: 'Other shop' }),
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
      c = row('3', { merchant: 'Other shop' });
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
  it('groups eight open questions into four and queues the full supplier group with one answer', async () => {
    const merchants = ['אלכסנדר דיבקה', 'אלכסנדר דיבקה', ' אלכסנדר  דיבקה ',
      'לאומי ויזה', 'לאומי ויזה', 'בי פרקטי', 'בי פרקטי', 'ספק נוסף'];
    const rows = merchants.map((merchant, i) => row(String(i + 1), { merchant }));
    const db = fixture(rows);
    const page = overview(rows, true);
    expect(page.count).toBe(4);
    expect(page.items.map((item) => item.transactions?.length ?? 1)).toEqual([3, 2, 2, 1]);
    const [{ id, version: before }] = page.items;
    const { version: saved } = await saveDraft(db, 'owner', 'biz', {
      id, version: before, cursor: id, draft: 'ציוד לעסק',
    });
    await expect(queueAnswers(db, 'owner', 'biz', { items: [{ id, version: saved }] }))
      .resolves.toMatchObject({ queued: 3, skipped: 0 });
    for (const item of rows.slice(0, 3)) {
      expect(item).toMatchObject({ state: 'pending', answer: 'ציוד לעסק' });
      expect(item.progress.previous).toContain('ציוד לעסק');
      expect(item.progress.ruleMode).toBe('normal');
    }
    expect(rows.slice(3).every((item) => item.state === 'waiting')).toBe(true);
    expect(overview(rows, false)).toMatchObject({ count: 3, batch: { pending: 3 } });
  });

  it('restores collapsed split answers, validates membership and forces every split row to one-time', async () => {
    const rows = [row('1'), row('2'), row('3')];
    const db = fixture(rows);
    const [q] = overview(rows, true).items;
    const change = { id: q.id, version: q.version, cursor: q.id, draft: 'עסקי' };
    for (const ids of [['other'], ['2', '2'], ['1','2','3']]) {
      await expect(saveDraft(db, 'owner', 'biz', { ...change,
        separate: ids.map(id => ({ id, draft: 'פרטי' })) })).rejects.toThrow();
    }
    const pick = { id: 5, name: 'אולפן', category: 'הפקות' };
    const saved = await saveDraft(db, 'owner', 'biz', { ...change, separate: [{ id: '2', draft: '', pick }] });
    const [restored] = overview(rows, true).items;
    expect(restored.separate).toEqual([{ id: '2', draft: '', pick }]);
    const body = { items: [{ id: q.id, version: saved.version }] };
    await expect(queueAnswers(db, 'owner', 'biz', body, false, async () => [])).rejects.toThrow('CATEGORY_NOT_READY');
    await queueAnswers(db, 'owner', 'biz', body, false, async () => [{ id: 5, name: pick.name, category: { name: pick.category } }]);
    expect(rows.map(r => r.answer)).toEqual(['עסקי', 'הפקות / אולפן', 'עסקי']);
    expect(rows.map(r => r.progress.ruleMode)).toEqual(['once','once','once']);
    expect(rows.map(r => r.progress.targetId)).toEqual([undefined,5,undefined]);
  });

  it('keeps incomplete splits as drafts without sending a partial group', async () => {
    const rows = [row('1'), row('2')];
    const db = fixture(rows);
    const [q] = overview(rows, true).items;
    const saved = await saveDraft(db, 'owner', 'biz', { ...q, cursor: q.id, draft: 'עסקי',
      separate: [{ id: '2', draft: '' }] });
    expect(overview(rows, true).drafts).toBe(0);
    await expect(queueAnswers(db, 'owner', 'biz', { items: [{ id: q.id, ...saved }] })).rejects.toThrow('Missing draft');
  });

  it('rejects a stale group when another transaction joins after the draft is saved', async () => {
    const rows = [row('1'), row('2')];
    const db = fixture(rows);
    const [{ id, version: before }] = overview(rows, true).items;
    const { version: saved } = await saveDraft(db, 'owner', 'biz', {
      id, version: before, cursor: id, draft: 'ציוד',
    });
    rows.push(row('3'));
    await expectAsyncConflict(queueAnswers(db, 'owner', 'biz', { items: [{ id, version: saved }] }));
    expect(rows.every((item) => item.state === 'waiting')).toBe(true);
  });

  it('preserves pre-existing individual drafts from the same supplier', () => {
    const a = row('1', { progress: { draft: 'עסקי' } });
    const b = row('2', { progress: { draft: 'פרטי' } });
    expect(overview([a, b], true)).toMatchObject({ count: 2, drafts: 2 });
  });

  it('keeps legacy questions visible without including a classified or unrelated row', async () => {
    const item = row('old', { label: null });
    const rows = [item, row('other', { label: 'business' }), row('closed', { eligible: 0 })];
    expect(overview(rows, true)).toMatchObject({ count: 1, items: [{ id: 'old' }] });
    const db = fixture(rows);
    const saved = await saveDraft(db, 'owner', 'biz', {
      id: item.id, version: version(item), draft: 'ציוד', cursor: item.id,
    });
    await expect(queueAnswers(db,'owner','biz',{ items:[{ id:item.id,version:saved.version }] }))
      .resolves.toMatchObject({ queued: 1 });
  });
  it('restores the legacy failed fallback question even when no label or text was saved', async () => {
    const item = row('failed', {state:'failed', label:null, question:null});
    const db = fixture([item]);
    const service = Object.assign(Object.create(AutoClassificationService.prototype), {
      db, continuationAccess: async () => {}, onboardingAnalyses: new Map(),
    });
    const page = await service.continuation(autoIdentity('owner'), 'biz', true);
    expect(page.items[0].question).toContain('עסקית או פרטית');
    expect(page).not.toHaveProperty('paused');
    await saveDraft(db, 'owner', 'biz', { id:item.id, cursor:item.id, version:page.items[0].version, draft:'ציוד' });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining("AND state IN ('waiting','failed')"), expect.anything());
  });
  it('counts unresolved manual rows only when the transaction still needs classification', () => {
    expect(overview([
      row('one', { state: 'resolved', failureKind: 'unclassified' }),
      row('two', { state: 'waiting', failureKind: 'manual', eligible: 0 }),
      row('three', { state: 'classified', failureKind: 'manual' }),
    ], false)).toMatchObject({ count: 0, manualReviewCount: 1 });
  });
  it('separates technical failures and retries without fabricating an answer', async () => {
    const item = row('1', { reason: 'בדיקת הסיווג לא הושלמה; לא הוצע סיווג' });
    expect(overview([item], true)).toMatchObject({ retryable: 1, count: 0 });
    await queueAnswers(fixture([item]), 'owner', 'biz', undefined, true);
    expect(item.state).toBe('pending');
  });
  it.each(['manual', 'unclassified'])('hides %s rows and prevents submission or retry', async failureKind => {
    const item = row('1', { failureKind, merchant: 'פיזבק טכנולו-י' });
    expect(overview([item], true)).toMatchObject({
      count: 0, retryable: 0, items: [],
    });
    expect(overview([item], true)).not.toHaveProperty('manualReview');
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
  function serviceFor(manager: ReturnType<typeof fixture>, transaction: jest.Mock) {
    const service = new AutoClassificationService(
      { transaction } as any, null, null, null, null, null, null, null,
    );
    manager.getRepository = () => ({ findOne: async () => ({ hasOpenBanking: true }) });
    jest.spyOn(service as any, 'continuationAccess').mockResolvedValue(undefined);
    jest.spyOn(service, 'profile').mockResolvedValue({ missing: [] } as any);
    const tick = jest.spyOn(service, 'tick').mockImplementation(() => new Promise<void>(() => {}));
    return { service, tick };
  }

  it.each(['submit', 'retry'] as const)('wakes the worker after %s commits without awaiting classification', async action => {
    const item = row('1', action === 'retry'
      ? { failureKind: 'technical' }
      : { progress: { draft: 'ציוד' } });
    const manager = fixture([item]);
    let commit!: () => void;
    const commitGate = new Promise<void>(resolve => { commit = resolve; });
    let staged!: () => void;
    const stagedGate = new Promise<void>(resolve => { staged = resolve; });
    const transaction = jest.fn(async work => {
      const result = await work(manager);
      staged();
      await commitGate;
      return result;
    });
    const { service, tick } = serviceFor(manager, transaction);
    const pending = service.changeContinuation(autoIdentity('owner'), 'biz', action,
      action === 'submit' ? { items: [{ id: item.id, version: version(item) }] } : undefined);
    await stagedGate;
    expect(tick).not.toHaveBeenCalled();
    commit();
    await expect(pending).resolves.toMatchObject({ queued: 1 });
    expect(tick).toHaveBeenCalledTimes(1);
    expect(tick).toHaveBeenCalledWith('owner');
  });

  it('keeps draft saves and failed commits from waking the worker', async () => {
    const item = row('1');
    const manager = fixture([item]);
    const transaction = jest.fn(async work => work(manager));
    const { service, tick } = serviceFor(manager, transaction);
    await service.changeContinuation(autoIdentity('owner'), 'biz', 'draft', {
      id: item.id, version: version(item), cursor: item.id, draft: 'ציוד',
    });
    transaction.mockImplementationOnce(async work => {
      await work(manager);
      throw Error('Commit failed');
    });
    await expect(service.changeContinuation(autoIdentity('owner'), 'biz', 'submit', {
      items: [{ id: item.id, version: version(item) }],
    })).rejects.toThrow('Commit failed');
    expect(tick).not.toHaveBeenCalled();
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
