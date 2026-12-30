import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { ExtractedDocument as Doc, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { FullTransactionCache as Cache } from '../transactions/full-transaction-cache.entity';
import { maxEvidenceDays } from './evidence-rank';

const digest = (...fields: unknown[]) => createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const money = (n: unknown) => (n == null ? null : Math.round(Number(n) * 100));
const day = (v: Date | string) => (v instanceof Date ? v.toISOString().slice(0, 10) : v?.slice(0, 10));
export interface Change {
  key: string;
  version: string;
  payment?: string;
  document?: number;
}

// Deliberately exclude transient cache ids, timestamps, sync runs and link state.
export function paymentChange(owner: string, p: Partial<Cache>): Change {
  const key = digest(owner, 'payment', p.externalTransactionId);
  return {
    key,
    payment: p.externalTransactionId,
    version: digest(
      key,
      money(p.amount),
      p.currency || 'ILS',
      day(p.transactionDate),
      p.merchantName,
      p.originalCurrency,
      money(p.originalAmount),
      day(p.purchaseDate),
      p.installmentNumber,
      p.installmentCount,
    ),
  };
}

export function documentChange(owner: string, d: Doc): Change {
  const key = digest(owner, 'document', d.id);
  return {
    key,
    document: d.id,
    version: digest(
      key,
      d.businessNumber,
      d.supplier,
      d.supplierId,
      d.documentType,
      day(d.date),
      money(d.amount),
      d.currency || 'ILS',
      d.pairedWithDocumentId,
    ),
  };
}

export interface Proposal {
  documentId: number;
  externalId: string;
  oldPayment: number | null;
  oldDocument: number | null;
}

// Keep discovery separate from authorization. Only exact amount, in-window
// pairs with one free side can challenge an existing link.
export async function discover(db: DataSource, owner: string, user: number, changes: Change[]) {
  const found = new Map<string, Proposal>();
  for (const field of ['payment', 'document'] as const) {
    const ids = changes.map((c) => c[field]).filter(Boolean);
    if (!ids.length) continue;
    const rows: Proposal[] = await db.query(
      `
      SELECT d.id AS documentId,c.externalTransactionId AS externalId,
        d.matched_transaction_id AS oldPayment,s.matched_document_id AS oldDocument
      FROM full_transactions_cache c
      JOIN extracted_document d ON d.user_id=? AND
        (d.amount=-c.amount OR d.amount=ABS(c.originalAmount))
      LEFT JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId
      WHERE c.userId=? AND ${field === 'payment' ? 'c.externalTransactionId' : 'd.id'} IN (?)
        AND c.amount<0 AND d.status=? AND d.deleted_at IS NULL AND d.confirmed_expense_id IS NULL
        AND ((d.matched_transaction_id IS NULL AND s.matched_document_id IS NOT NULL)
          OR (d.match_status='matched' AND d.matched_transaction_id IS NOT NULL AND s.matched_document_id IS NULL))
        AND ABS(DATEDIFF(d.date,CASE WHEN c.installmentCount>1 THEN c.purchaseDate ELSE c.transactionDate END))<=?`,
      [user, owner, ids, ExtractedDocStatus.PENDING_REVIEW, maxEvidenceDays],
    );
    for (const row of rows) found.set(row.documentId + ':' + row.externalId, row);
  }
  return [...found.values()];
}

export async function processChanges(
  db: DataSource,
  owner: string,
  user: number,
  inputs: Change[],
  correct: (proposal: Proposal) => Promise<boolean>,
) {
  const unique = [...new Map(inputs.map((x) => [x.key, x])).values()];
  let count = 0;
  for (let i = 0; i < unique.length; i += 500) {
    const batch = unique.slice(i, i + 500);
    const stored = await db.query(
      'SELECT input_key,version_key FROM evidence_input_versions WHERE owner_index=? AND input_key IN (?)',
      [user, batch.map((x) => x.key)],
    );
    const versions = new Map(stored.map((row) => [row.input_key, row.version_key]));
    let changed = batch.filter((x) => versions.get(x.key) !== x.version);
    // A file can finish OCR between eviction and the first bank refresh.
    // Keep it unseen until there are charges against which to evaluate it.
    if (
      changed.some((x) => x.document) &&
      !(await db.query('SELECT 1 FROM full_transactions_cache WHERE userId=? LIMIT 1', [owner])).length
    ) {
      changed = changed.filter((x) => x.payment);
    }
    if (!changed.length) continue;
    for (const proposal of await discover(db, owner, user, changed)) if (await correct(proposal)) count++;
    // A failed correction never acknowledges its batch. Retries recheck live links.
    await db.query(
      'INSERT INTO evidence_input_versions(owner_index,input_key,version_key) VALUES ? ' +
        'ON DUPLICATE KEY UPDATE version_key=VALUES(version_key)',
      [changed.map((x) => [user, x.key, x.version])],
    );
  }
  return count;
}
