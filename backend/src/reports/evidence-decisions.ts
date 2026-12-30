import { appendLinkEvent } from './link-history';
import type { ExtractedDocument } from '../documents/extracted-document.entity';
import type { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { ConflictException } from '@nestjs/common';
import type { EntityManager, DataSource } from 'typeorm';

type Database = Pick<EntityManager | DataSource, 'query'>;
export const pairKey = (transaction: number, document: number) => transaction + ':' + document;

export async function dismissedPairs(db: Database, owner: string, ids: number[], documents: Pick<ExtractedDocument, "id" | "pairedWithDocumentId">[] = []) {
  if (!ids.length) return new Set<string>();
  const primary = new Map(documents.filter(d => d.pairedWithDocumentId).map(d => [d.pairedWithDocumentId, d.id]));
  const rows = await db.query(
    "SELECT transaction_id, document_id FROM evidence_decisions WHERE owner_uid=? AND document_id IN (?) AND decision='dismiss'",
    [owner, [...ids, ...primary.keys()]],
  );
  return new Set<string>(rows.map(row => pairKey(row.transaction_id, primary.get(row.document_id) ?? row.document_id)));
}

// All decisions take the same payment and document write locks before this check.
// A dismissal must survive a background rematch and a refresh in a second tab.
export async function recordDecision(db: Database, owner: string, business: string, transaction: number,
  document: number, decision: 'accept' | 'dismiss' | 'auto', reason: string, override?: 'explicit' | 'undo') {
  const keys = [owner, business, transaction, document];
  const prior = await db.query(
    "SELECT decision FROM evidence_decisions WHERE owner_uid=? AND business_number=? AND transaction_id=? AND document_id=? FOR UPDATE", keys);
  if (prior[0]?.decision === 'dismiss' && !override) throw new ConflictException('ההמלצה כבר נדחתה');
  await db.query(
    'INSERT INTO evidence_decisions(owner_uid,business_number,transaction_id,document_id,decision,reason) VALUES(?,?,?,?,?,?) ' +
    'ON DUPLICATE KEY UPDATE decision=VALUES(decision), reason=VALUES(reason), decided_at=CURRENT_TIMESTAMP(3)',
    [...keys, decision, reason]);
}

export async function recordManualLink(manager: EntityManager, owner: string, business: string,
  transactionId: number, doc: ExtractedDocument, charge: Partial<FullTransactionCache>, reason = 'שיוך ידני') {
  await recordDecision(manager,owner,business,transactionId,doc.id,'accept',reason,'explicit');
  await appendLinkEvent(manager,{owner,business,transactionId,documentId:doc.id,action:'manual',reason,doc,charge});
}
