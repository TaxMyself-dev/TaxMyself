import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';
import { ACTIVE_SETUP_SOURCE_SQL } from '../agent-onboarding/source-activity';
import { onboardingDateSql } from '../shared/onboarding-window';
import { experimentDateSql } from '../shared/dev-onboarding-experiment';
import { fingerprint } from './auto-classification.policy';

interface Progress {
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
export interface Change {
  id: string;
  version: string;
  draft: string;
  cursor: string;
}
export interface Submission {
  items: Pick<Change, 'id' | 'version'>[];
}

function progress(row: Item): Progress {
  return typeof row.progress === 'string'
    ? JSON.parse(row.progress)
    : row.progress || {};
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
function manual(row: Item) {
  return row.failureKind === 'manual';
}

function waiting(row: Item) {
  return (
    row.state === 'waiting' &&
    row.label === 'clarification' &&
    !!row.question &&
    !!Number(row.eligible)
  );
}

// Only committed items participate. A run survives restarts and remains traceable
// after a guarded financial write removes the transaction from the eligible set.
export async function readItems(
  db: Pick<EntityManager, 'query'>,
  owner: string,
  business: string,
  ids?: string[],
): Promise<Item[]> {
  return db.query(
    `SELECT i.id,i.state,i.question,i.reason,i.updated_at AS updated,c.note,
    JSON_UNQUOTE(JSON_EXTRACT(i.display_json,'$.clarificationKind')) AS failureKind,
    CASE WHEN i.state='classified' AND t.privateOverride=1 THEN 'private'
         ELSE JSON_UNQUOTE(JSON_EXTRACT(i.display_json,'$.onboardingModelLabel')) END AS label,
    JSON_EXTRACT(i.display_json,'$.continuation') AS progress,
    c.merchantName AS merchant,c.transactionDate AS date,c.amount,c.currency,COALESCE(s.sourceName,c.billName) AS account,
    (c.businessNumber=i.business_number AND c.amount<0 AND c.confirmed=0 AND c.isLocked=0
     AND COALESCE(c.category,'')='' AND t.id IS NULL AND b.businessNumber=i.business_number
     AND b.usageType IN ('business','home','mixed') AND ${ACTIVE_SETUP_SOURCE_SQL}
     ${onboardingDateSql()} ${experimentDateSql(owner)}) AS eligible
    FROM agent_auto_items i
    LEFT JOIN full_transactions_cache c ON c.userId=i.owner_uid AND c.externalTransactionId=i.external_id
    LEFT JOIN source s ON s.id=c.sourceRecordId AND s.userId=i.owner_uid
    LEFT JOIN bill b ON b.id=c.billId AND b.id=s.billId AND b.userId=i.owner_uid
    LEFT JOIN slim_transactions t ON t.userId=i.owner_uid AND t.externalTransactionId=i.external_id AND t.classificationType IS NOT NULL
    WHERE i.owner_uid=? AND i.business_number=? AND
    ${
      ids
        ? 'i.id IN (' + ids.map(() => '?').join(',') + ')'
        : "(i.state='waiting' OR ((i.state IN ('pending','retry') OR i.updated_at>=DATE_SUB(NOW(),INTERVAL 7 DAY)) AND JSON_EXTRACT(i.display_json,'$.continuation.run') IS NOT NULL))"
    }
    ORDER BY c.transactionDate DESC,i.id ${ids ? 'FOR UPDATE' : ''}`,
    [owner, business, ...(ids || [])],
  );
}

export function overview(rows: Item[], details: boolean) {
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
  const cursor = last ? progress(last).cursor : undefined;
  const questions = open.filter((row) => !technical(row) && !manual(row));
  // Keep the user's place and saved work even when more than a page arrived.
  if (details && questions.length > 300) {
    const priority = (r: Item) =>
      r.id === cursor
        ? -2
        : progress(r).draft?.trim()
        ? -1
        : progress(r).touched || 0;
    questions.sort((a, b) => priority(a) - priority(b));
  }
  return {
    count: questions.length,
    drafts: questions.filter((row) => progress(row).draft?.trim()).length,
    retryable: open.filter(technical).length,
    manualReview: open.filter(manual).map(({ id, merchant, date }) => ({ id, merchant, date })),
    cursor,
    items: details
      ? questions.slice(0, 300).map((row) => ({
          id: row.id,
          version: version(row),
          question: row.question,
          merchant: row.merchant,
          amount: Number(row.amount),
          currency: row.currency,
          date: row.date,
          account: row.account,
          draft: progress(row).draft || '',
          rounds: progress(row).rounds || 0,
          note: row.note && row.note !== row.merchant ? row.note : undefined,
        }))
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
          waiting: batch.filter((row) => waiting(row) && !technical(row) && !manual(row))
            .length,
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
) {
  validateItems([change]);
  if (
    typeof change.draft !== 'string' ||
    change.draft.length > 1500 ||
    typeof change.cursor !== 'string' ||
    change.cursor.length > 36
  )
    throw new BadRequestException('Invalid draft');
  const [row] = await readItems(db, owner, business, [change.id]);
  if (
    !row ||
    !waiting(row) ||
    technical(row) || manual(row) ||
    (version(row) !== change.version && progress(row).draft !== change.draft)
  )
    throw new ConflictException('Question changed');
  const meta = {
    ...progress(row),
    draft: change.draft,
    cursor: change.cursor,
    touched: Date.now(),
  };
  await db.query(
    `UPDATE agent_auto_items SET display_json=JSON_SET(display_json,'$.continuation',CAST(? AS JSON))
    WHERE owner_uid=? AND business_number=? AND id=? AND state='waiting'`,
    [JSON.stringify(meta), owner, business, row.id],
  );
  return { version: version({ ...row, progress: meta }) };
}

// Caller holds the owner and consent locks. No model calls under transaction locks.
export async function queueAnswers(
  db: EntityManager,
  owner: string,
  business: string,
  body: Submission,
  retry = false,
) {
  if (!retry) validateItems(body?.items);
  const candidates = retry
    ? (await readItems(db, owner, business))
        .filter((r) => waiting(r) && technical(r))
        .slice(0, 300)
        .map((row) => ({ id: row.id, version: version(row) }))
    : body.items;
  if (!candidates.length) throw new ConflictException('No items');
  const rows = await readItems(
    db,
    owner,
    business,
    candidates.map((i) => i.id),
  );
  const run = randomUUID(),
    submitted = Date.now();
  let queued = 0;
  for (const row of rows) {
    if (!waiting(row) || manual(row) || technical(row) !== retry) continue;
    const meta = progress(row);
    if (version(row) !== candidates.find((i) => i.id === row.id)?.version)
      throw new ConflictException('Draft changed');
    const answer = meta.draft?.trim();
    if (!retry && !answer) throw new ConflictException('Missing draft');
    const next: Progress = {
      run,
      submitted,
      rounds: (meta.rounds || 0) + (retry ? 0 : 1),
      previous: retry
        ? meta.previous
        : [
            meta.previous,
            'שאלת הסוכן: ' + row.question,
            'תשובת המשתמש: ' + answer,
          ]
            .filter(Boolean)
            .join('\n')
            .slice(-3000),
    };
    const result = await db.query(
      `UPDATE agent_auto_items SET display_json=JSON_SET(display_json,'$.continuation',CAST(? AS JSON)),
      answer=COALESCE(?,answer),state='pending',attempts=0,retry_at=NULL,read_at=NOW(3),updated_at=NOW(3)
      WHERE owner_uid=? AND business_number=? AND id=? AND state='waiting'`,
      [JSON.stringify(next), retry ? null : answer, owner, business, row.id],
    );
    queued += Number(result.affectedRows);
  }
  if (!queued) throw new ConflictException('No questions left');
  await db.query(
    'UPDATE agent_auto_preferences SET scan_cursor=0,next_scan_at=NOW(3) WHERE owner_uid=?',
    [owner],
  );
  return { run, queued, skipped: candidates.length - queued };
}
