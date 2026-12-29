import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';
import { ACTIVE_SETUP_SOURCE_SQL } from '../agent-onboarding/source-activity';
import { classificationDateSql } from './classification-window';
import { verifiedDemoOwner } from '../demo-data/onboarding/access';
import { experimentDateSql } from '../shared/dev-onboarding-experiment';
import { fingerprint } from './auto-classification.policy';

export interface CategoryPick { id: number; category: string; name: string }
export interface Reply { draft: string; pick?: CategoryPick }
interface Options {
  oneTime?: boolean;
  pick?: CategoryPick;
  separate?: (Reply & { id: string })[];
}

interface Progress extends Options {
  ruleMode?: 'normal' | 'once';
  targetId?: number;
  answerGroup?: string;
  draft?: string;
  cursor?: string;
  touched?: number;
  run?: string;
  submitted?: number;
  rounds?: number;
  previous?: string;
}
interface Item {
  id: string;
  state: string;
  question: string;
  reason: string;
  updated: Date;
  merchant: string;
  amount: number;
  currency: string;
  date: string;
  account: string;
  note?: string;
  failureKind?: string;
  eligible: number;
  label: string;
  progress: Progress | string | null;
}
export interface Change extends Options {
  id: string;
  version: string;
  draft: string;
  cursor: string;
}
export interface Submission {
  items: Pick<Change, 'id' | 'version'>[];
}

type QuestionGroupMember = Pick<Item, 'id' | 'merchant' | 'progress'>;

function progress(row: QuestionGroupMember): Progress {
  return typeof row.progress === 'string'
    ? JSON.parse(row.progress)
    : row.progress || {};
}
// MySQL normalizes JSON object key order on persistence.
function pickVersion(pick?: CategoryPick) {
  return pick && [pick.id, pick.category, pick.name];
}
export function version(row: Item) {
  return fingerprint([
    row.id,
    row.updated,
    row.question,
    row.date,
    row.amount,
    row.currency,
    row.merchant,
    row.account,
    row.note,
    progress(row).draft,
    progress(row).rounds,
    progress(row).oneTime,
    pickVersion(progress(row).pick),
    progress(row).separate?.map(r => [r.id, r.draft, pickVersion(r.pick)]),
  ]);
}
function technical(row: Item) {
  if (row.failureKind) return row.failureKind === 'technical';
  // Compatibility with questions saved before the explicit failure marker.
  return (
    row.reason === 'בדיקת הסיווג לא הושלמה; לא הוצע סיווג' ||
    row.reason === 'הנתונים השתנו או שהסיווג מחייב בדיקה'
  );
}
function waiting(row: Item) {
  return (
    row.state === 'waiting' &&
    row.failureKind !== 'manual' && row.failureKind !== 'unclassified' &&
    (row.label === 'clarification' || row.label == null) &&
    !!row.question &&
    !!Number(row.eligible)
  );
}

function hasDraft(row: QuestionGroupMember) {
  const meta = progress(row);
  return !!(meta.draft?.trim() || meta.pick || meta.separate?.length || meta.oneTime);
}

function validateOptions(change: Change, group: Item[]): Options {
  const { oneTime = false, separate = [] } = change;
  if (typeof oneTime !== 'boolean' || !Array.isArray(separate) || separate.length >= group.length)
    throw new BadRequestException('Invalid split');
  const ids = new Set(group.map(row => row.id));
  const pick = (value?: CategoryPick) => {
    if (value === undefined) return;
    if (!value || !Number.isSafeInteger(value.id) || value.id <= 0 ||
      [value.category, value.name].some(s => typeof s !== 'string' || !s.trim() || s.length > 255))
      throw new BadRequestException('Invalid category');
    return { id: value.id, category: value.category, name: value.name };
  };
  return { oneTime, pick: pick(change.pick), separate: separate.map(r => {
    if (!r || !ids.delete(r.id) || typeof r.draft !== 'string' || r.draft.length > 1500)
      throw new BadRequestException('Invalid transaction reply');
    return { id: r.id, draft: r.draft, pick: pick(r.pick) };
  }) };
}

function complete(group: Item[]) {
  const meta = progress(group[0]);
  if (!meta.draft?.trim() && !meta.pick) return false;
  if (!meta.separate?.length) return true;
  const ids = new Set(group.map(row => row.id));
  return meta.separate.length < group.length && meta.separate.every(r =>
    (r.draft.trim() || r.pick) && ids.delete(r.id));
}

export function questionGroups(rows: Item[]): Item[][];
export function questionGroups(rows: Item[], live: QuestionGroupMember[]): QuestionGroupMember[][];
export function questionGroups(rows: Item[], live: QuestionGroupMember[] = []) {
  const byMerchant = new Map<string, QuestionGroupMember[]>();
  for (const row of [...rows.filter(row => waiting(row) && !technical(row)), ...live]) {
    const merchant = row.merchant?.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
    const key = merchant
      ? JSON.stringify([merchant, progress(row).previous || ''])
      : JSON.stringify([row.id]);
    const group = byMerchant.get(key) || [];
    group.push(row);
    byMerchant.set(key, group);
  }
  return [...byMerchant.values()].flatMap((group) => {
    // Existing individual answers belong to their original transactions.
    if (group.filter(hasDraft).length > 1)
      return group.map((row) => [row]);
    const representative = group.find(hasDraft) ||
      group.reduce((latest, row) => (progress(row).touched || 0) >
        (progress(latest).touched || 0) ? row : latest);
    return [[representative, ...group.filter((row) => row !== representative)]];
  });
}

function groupVersion(group: Item[]) {
  return group.length === 1 ? version(group[0]) : fingerprint(group.map(version));
}

function groupQuestion(group: Item[], merchant = group[0].merchant) {
  const [row] = group;
  if (group.length === 1) return row.question;
  const questions = [...new Set(group.map((item) => item.question.trim()))];
  return questions.length === 1
    ? `לגבי ${group.length} התנועות של ${merchant}: ${questions[0]}`
    : `מה מטרת ${group.length} התנועות של ${merchant}, והאם הן עסקיות או פרטיות?`;
}

// Only committed items participate. A run survives restarts and remains traceable
// after a guarded financial write removes the transaction from the eligible set.
export async function readItems(
  db: Pick<EntityManager, 'query'>,
  owner: string,
  business: string,
  ids?: string[],
  range?: string,
): Promise<Item[]> {
  const dates = typeof range === 'string' ? range.split('/') : [];
  if (range !== undefined && (dates.length !== 2 || dates[0] > dates[1] ||
    dates.some(day => !/^20\d\d-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day))) {
    throw new BadRequestException('Invalid continuation date range');
  }
  const demo = await verifiedDemoOwner(db, owner, business);
  const rows: Item[] = await db.query(
    `SELECT i.id,i.state,i.question,i.reason,i.updated_at AS updated,c.note,
    JSON_UNQUOTE(JSON_EXTRACT(i.display_json,'$.clarificationKind')) AS failureKind,
    CASE WHEN i.state='classified' AND t.privateOverride=1 THEN 'private'
         ELSE JSON_UNQUOTE(JSON_EXTRACT(i.display_json,'$.onboardingModelLabel')) END AS label,
    JSON_EXTRACT(i.display_json,'$.continuation') AS progress,
    c.merchantName AS merchant,c.transactionDate AS date,c.amount,c.currency,COALESCE(s.sourceName,c.billName) AS account,
    (c.businessNumber=i.business_number AND c.amount<0 AND c.confirmed=0 AND c.isLocked=0
     AND COALESCE(c.category,'')='' AND t.id IS NULL AND b.businessNumber=i.business_number
     AND b.usageType IN ('business','home','mixed') AND ${ACTIVE_SETUP_SOURCE_SQL}
     ${demo ? classificationDateSql(demo) : ''} ${experimentDateSql(owner)}) AS eligible
    FROM agent_auto_items i
    LEFT JOIN full_transactions_cache c ON c.userId=i.owner_uid AND c.externalTransactionId=i.external_id
    LEFT JOIN source s ON s.id=c.sourceRecordId AND s.userId=i.owner_uid
    LEFT JOIN bill b ON b.id=c.billId AND b.id=s.billId AND b.userId=i.owner_uid
    LEFT JOIN slim_transactions t ON t.userId=i.owner_uid AND t.externalTransactionId=i.external_id AND t.classificationType IS NOT NULL
    WHERE i.owner_uid=? AND i.business_number=?
    ${dates.length ? 'AND c.transactionDate >= ? AND c.transactionDate < DATE_ADD(?, INTERVAL 1 DAY)' : ''}
    AND ${
      ids
        ? 'i.id IN (' + ids.map(() => '?').join(',') + ')'
        : `(i.state IN ('waiting','failed')
            OR (i.state='resolved' AND JSON_UNQUOTE(JSON_EXTRACT(i.display_json,'$.clarificationKind')) IN ('manual','unclassified') AND t.id IS NULL)
            OR ((i.state IN ('pending','retry') OR i.updated_at>=DATE_SUB(NOW(),INTERVAL 7 DAY)) AND JSON_EXTRACT(i.display_json,'$.continuation.run') IS NOT NULL))`
    }
    ORDER BY c.transactionDate DESC,i.id ${ids ? 'FOR UPDATE' : ''}`,
    [owner, business, ...dates, ...(ids || [])],
  );
  // The old inbox treated failed rows as questions. Preserve this for reads,
  // draft versions and locked submission without rewriting historical records.
  return rows.map(row => row.state === 'failed' ? {
    ...row, state: 'waiting', label: 'clarification',
    question: row.question || 'האם התנועה עסקית או פרטית, ואיזו קטגוריה מתאימה לה?',
  } : row);
}

function transactionDetails(row: Item) {
  return {
    id: row.id,
    amount: Number(row.amount),
    currency: row.currency,
    date: row.date,
    account: row.account,
    note: row.note && row.note !== row.merchant ? row.note : undefined,
  };
}

export function overview(rows: Item[], details: boolean, display?: (ids: string[], name: string) => string) {
  const open = rows.filter(waiting);
  const newest = rows.reduce<Item | undefined>(
    (latest, row) =>
      (progress(row).submitted || 0) >
      (latest ? progress(latest).submitted || 0 : 0)
        ? row
        : latest,
    undefined,
  );
  const run = newest && progress(newest).run;
  const batch = run ? rows.filter((row) => progress(row).run === run) : [];
  const pending = batch.filter(
    (row) => Number(row.eligible) && ['pending', 'retry'].includes(row.state),
  ).length;
  const last =
    details &&
    open.reduce<Item | undefined>(
      (prev, row) =>
        (progress(row).touched || 0) > (prev ? progress(prev).touched || 0 : 0)
          ? row
          : prev,
      undefined,
    );
  const questions = questionGroups(open);
  const savedCursor = last ? progress(last).cursor : undefined;
  const cursor = questions.find((group) => group.some((row) => row.id === savedCursor))?.[0].id ?? savedCursor;
  // Keep the user's place and saved work even when more than a page arrived.
  if (details && questions.length > 300) {
    const priority = (r: Item) =>
      r.id === cursor
        ? -2
        : hasDraft(r)
        ? -1
        : progress(r).touched || 0;
    questions.sort(([a], [b]) => priority(a) - priority(b));
  }
  return {
    count: questions.length,
    drafts: questions.filter(complete).length,
    retryable: open.filter(technical).length,
    manualReviewCount: rows.filter(row => !!Number(row.eligible) &&
      (row.state === 'waiting' || row.state === 'resolved') &&
      (row.failureKind === 'manual' || row.failureKind === 'unclassified')).length,
    cursor,
    items: details
      ? questions.slice(0, 300).map((group) => {
          const [row] = group;
          const merchant = display?.(group.map(item => item.id), row.merchant) ?? row.merchant;
          return {
            version: groupVersion(group),
            question: groupQuestion(group, merchant),
            merchant,
            ...transactionDetails(row),
            transactions: group.length > 1 ? group.map(transactionDetails) : undefined,
            draft: progress(row).draft || '',
            oneTime: progress(row).oneTime ?? false,
            separate: progress(row).separate?.filter(r => group.some(t => t.id === r.id)) ?? [],
            pick: progress(row).pick,
            rounds: progress(row).rounds || 0,
          };
        })
      : undefined,
    batch: run
      ? {
          run,
          total: batch.length,
          pending,
          business: batch.filter(
            (row) => row.state === 'classified' && row.label === 'business',
          ).length,
          private: batch.filter(
            (row) => row.state === 'classified' && row.label === 'private',
          ).length,
          waiting: questionGroups(batch).length,
        }
      : null,
  };
}

export function validateItems(items: Submission['items']) {
  if (
    !Array.isArray(items) ||
    !items.length ||
    items.length > 300 ||
    items.some(
      (i) =>
        !i ||
        typeof i.id !== 'string' ||
        !i.id ||
        i.id.length > 36 ||
        typeof i.version !== 'string' ||
        i.version.length !== 64,
    ) ||
    new Set(items.map((i) => i.id)).size !== items.length
  )
    throw new BadRequestException('Invalid selection');
}

export async function saveDraft(
  db: EntityManager,
  owner: string,
  business: string,
  change: Change,
  range?: string,
) {
  validateItems([change]);
  if (
    typeof change.draft !== 'string' ||
    change.draft.length > 1500 ||
    typeof change.cursor !== 'string' ||
    change.cursor.length > 36
  )
    throw new BadRequestException('Invalid draft');
  const group = questionGroups(await readItems(db, owner, business, undefined, range))
    .find(([row]) => row.id === change.id);
  const row = group?.[0];
  if (!group || !row || groupVersion(group) !== change.version)
    throw new ConflictException('Question changed');
  const meta = {
    ...progress(row),
    ...validateOptions(change, group),
    draft: change.draft,
    cursor: change.cursor,
    touched: Date.now(),
  };
  await db.query(
    `UPDATE agent_auto_items SET display_json=JSON_SET(display_json,'$.continuation',CAST(? AS JSON))
    WHERE owner_uid=? AND business_number=? AND id=? AND state IN ('waiting','failed')`,
    [JSON.stringify(meta), owner, business, row.id],
  );
  return { version: groupVersion([{ ...row, progress: meta }, ...group.slice(1)]) };
}

// Caller holds the owner and schedule locks. No model calls under transaction locks.
export async function queueAnswers(
  db: EntityManager,
  owner: string,
  business: string,
  body: Submission,
  retry = false,
  available?: () => Promise<readonly { id: number; name: string; category: { name: string } }[]>,
  range?: string,
) {
  if (!retry) validateItems(body?.items);
  const snapshot = await readItems(db, owner, business, undefined, range);
  const groups = retry
    ? snapshot.filter((row) => waiting(row) && technical(row)).slice(0, 300).map((row) => [row])
    : questionGroups(snapshot);
  const candidates = retry
    ? groups.map(([row]) => ({ id: row.id, version: version(row) }))
    : body.items;
  const byId = new Map(groups.map((group) => [group[0].id, group]));
  const selected = candidates.flatMap((candidate) => {
    const group = byId.get(candidate.id);
    if (!group) return [];
    if (candidate.version !== groupVersion(group))
      throw new ConflictException('Draft changed');
    const meta = progress(group[0]);
    if (!retry && !complete(group)) throw new ConflictException('Missing draft');
    const question = groupQuestion(group);
    const separate = new Map(meta.separate?.map(r => [r.id, r]));
    const ruleMode = meta.oneTime || separate.size ? 'once' as const : 'normal' as const;
    return group.map(row => {
      const reply = separate.get(row.id) ?? meta;
      const pick = retry ? undefined : reply.pick;
      const answer = reply.draft?.trim() || (pick ? pick.category + ' / ' + pick.name : undefined);
      return { row, answer, question: separate.size ? row.question : question, pick, ruleMode, answerGroup: candidate.id };
    });
  });
  if (!selected.length) throw new ConflictException('No questions left');
  if (selected.some(r => r.pick)) {
    const catalog = await available?.();
    for (const { pick } of selected) {
      if (pick && !catalog?.some(c => c.id === pick.id && c.name === pick.name && c.category.name === pick.category))
        throw new ConflictException('CATEGORY_NOT_READY');
    }
  }
  const run = randomUUID(), submitted = Date.now();
  let queued = 0;
  // Lock and verify the exact selected membership before making any writes.
  for (let start = 0; start < selected.length; start += 300) {
    const chunk = selected.slice(start, start + 300);
    const locked = await readItems(db, owner, business, chunk.map(({ row }) => row.id), range);
    const lockedById = new Map(locked.map((row) => [row.id, row]));
    for (const { row } of chunk) {
      const current = lockedById.get(row.id);
      if (!current || !waiting(current) || technical(current) !== retry ||
        version(current) !== version(row))
        throw new ConflictException('Question changed');
    }
  }
  for (const { row, answer, question, pick, ruleMode, answerGroup } of selected) {
    const meta = progress(row);
    const next: Progress = {
      run,
      submitted,
      ruleMode: retry ? meta.ruleMode : ruleMode,
      targetId: retry ? meta.targetId : pick?.id,
      answerGroup: retry ? meta.answerGroup : answerGroup,
      rounds: (meta.rounds || 0) + (retry ? 0 : 1),
      previous: retry
        ? meta.previous
        : [
            meta.previous,
            'שאלת הסוכן: ' + question,
            'תשובת המשתמש: ' + answer,
          ]
            .filter(Boolean)
            .join('\n')
            .slice(-3000),
    };
    const result = await db.query(
      `UPDATE agent_auto_items SET display_json=JSON_SET(display_json,'$.continuation',CAST(? AS JSON)),
      answer=COALESCE(?,answer),state='pending',attempts=0,retry_at=NULL,read_at=NOW(3),updated_at=NOW(3)
      WHERE owner_uid=? AND business_number=? AND id=? AND state IN ('waiting','failed')`,
      [JSON.stringify(next), retry ? null : answer, owner, business, row.id],
    );
    if (Number(result.affectedRows) !== 1) throw new ConflictException('Question changed');
    queued++;
  }
  if (!queued) throw new ConflictException('No questions left');
  await db.query(
    'UPDATE agent_auto_preferences SET scan_cursor=0,next_scan_at=NOW(3) WHERE owner_uid=?',
    [owner],
  );
  return { run, queued, skipped: candidates.filter(({ id }) => !byId.has(id)).length };
}
