import { createHash } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import type { FullTransactionCache } from './full-transaction-cache.entity';
import { normalizeSupplierName } from '../shared/supplier-identity.util';

type Row = Partial<FullTransactionCache>;
type Sql = Pick<EntityManager, 'query'>;

export function seriesDigest(row: Row): Buffer | null {
  const { installmentNumber: n, installmentCount: total, purchaseDate, sourceRecordId, originalAmount, originalCurrency } = row;
  const merchant = normalizeSupplierName(row.merchantName);
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(total) || !(total > 1 && n >= 1 && n <= total)
      || !sourceRecordId || !merchant || !originalCurrency || !(Number(originalAmount) > 0)
      || !(Number(row.amount) < 0) || !purchaseDate || !Number.isFinite(new Date(purchaseDate).getTime())) return null;
  // A recurring amount/merchant alone can never group payments. Distinct provider
  // keys separate otherwise identical purchases. Duplicate positions fail closed.
  return createHash('sha256').update(JSON.stringify([
    sourceRecordId, new Date(purchaseDate).toISOString().slice(0, 10), merchant,
    Math.round(Number(originalAmount) * 100), originalCurrency, total, row.installmentSeriesKey || null,
  ])).digest();
}

export async function recordMembership(db: Sql, owner: string, rows: Row[]) {
  const values = rows.flatMap(row => {
    const digest = seriesDigest(row);
    return digest && row.externalTransactionId ? [[owner, row.externalTransactionId, digest, row.installmentNumber]] : [];
  });
  if (!values.length) return;
  await db.query('INSERT INTO card_installment_members(owner_uid,external_id,series,position_no) VALUES ' +
    values.map(() => '(?,?,?,?)').join(',') +
    ' ON DUPLICATE KEY UPDATE series=VALUES(series),position_no=VALUES(position_no)', values.flat());
}

// Derive secondary references from a live, reciprocal primary link. Unlink,
// rejection, owner/business changes and deletion invalidate them immediately.
// The later charges remain in cashflow but cannot post the full invoice again.
const relationship = `
  FROM card_installment_members part
  JOIN card_installment_members anchor ON anchor.owner_uid=part.owner_uid
    AND anchor.series=part.series AND anchor.position_no=1
  JOIN slim_transactions first_tx ON first_tx.userId=anchor.owner_uid AND first_tx.externalTransactionId=anchor.external_id
  JOIN user account ON account.firebaseId=anchor.owner_uid
  JOIN extracted_document evidence ON evidence.id=first_tx.matched_document_id
    AND evidence.user_id=account.\`index\` AND evidence.matched_transaction_id=first_tx.id
  WHERE part.owner_uid=slim.userId AND part.external_id=slim.externalTransactionId
    AND part.position_no=cache.installmentNumber AND part.position_no>1
    AND BINARY first_tx.businessNumber=BINARY slim.businessNumber AND BINARY evidence.business_number=BINARY slim.businessNumber
    AND first_tx.isRejected=0 AND first_tx.reviewDisposition IS NULL
    AND evidence.deleted_at IS NULL AND evidence.status IN ('pending_review','approved')
    AND evidence.amount=cache.originalAmount AND BINARY COALESCE(evidence.currency,'ILS')=BINARY cache.originalCurrency
    AND slim.matched_document_id IS NULL AND slim.isRejected=0 AND slim.reviewDisposition IS NULL
    AND cache.amount<0
    AND NOT EXISTS (SELECT 1 FROM full_transactions_cache live
      WHERE live.userId=anchor.owner_uid AND live.externalTransactionId=anchor.external_id
        AND (NOT (live.installmentNumber <=> 1) OR live.amount>=0
          OR NOT (live.originalAmount <=> cache.originalAmount)
          OR NOT (BINARY live.originalCurrency <=> BINARY cache.originalCurrency)))
    AND NOT EXISTS (SELECT 1 FROM card_installment_members dup WHERE dup.owner_uid=part.owner_uid
      AND dup.series=part.series GROUP BY dup.position_no HAVING COUNT(*)>1)`;

export const withoutSharedInvoice = '(cache.installmentNumber IS NULL OR cache.installmentNumber<=1 OR NOT EXISTS (SELECT 1 ' + relationship + '))';

export async function sharedInvoices(db: Sql, owner: string, business: string, ids: number[]) {
  const links = new Map<number, number>();
  if (!ids.length) return links;
  const rows = await db.query(`SELECT slim.id, (SELECT evidence.id ${relationship}) AS evidenceId
    FROM slim_transactions slim JOIN full_transactions_cache cache
      ON cache.userId=slim.userId AND cache.externalTransactionId=slim.externalTransactionId
    WHERE BINARY slim.userId=BINARY ? AND BINARY slim.businessNumber=BINARY ? AND slim.id IN (?)`, [owner, business, ids]);
  for (const row of rows) if (row.evidenceId) links.set(Number(row.id), Number(row.evidenceId));
  return links;
}
