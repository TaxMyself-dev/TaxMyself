import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import type { ExtractedDocument } from '../documents/extracted-document.entity';
import type { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { merchantKey } from './merchant-score';

type Store = Pick<EntityManager, 'query'>;
interface LinkEvent {
  owner: string;
  business: string;
  transactionId: number;
  documentId: number;
  action: 'auto' | 'manual' | 'unlink' | 'undo' | 'dismiss';
  reason?: string;
  note?: string;
  score?: number;
  doc: Partial<ExtractedDocument>;
  charge: Partial<FullTransactionCache>;
  previous?: string;
  undoToken?: string;
}

const digest = (token: string) => createHash('sha256').update(token).digest();

// Caller holds both source rows for writing. Never append outside that transaction.
export async function appendLinkEvent(manager: Store, event: LinkEvent): Promise<void> {
  const {owner, business, transactionId, documentId, action, reason, note, score, previous, undoToken, doc, charge} = event;
  if (!owner || !business || !transactionId || !documentId || (action === 'dismiss' && !reason) || (action === 'unlink' && (!reason || !previous || !undoToken)))
    throw new ConflictException('חסרים פרטי שיוך');
  await manager.query(
    'INSERT INTO evidence_link_events (owner_uid,business_number,transaction_id,document_id,action,' +
    'reason,note,score,previous_link,undo_hash,supplier_key,merchant_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [owner, business, transactionId, documentId, action, reason ?? null, note?.trim() || null, score ?? null,
      previous ?? null, action === 'unlink' ? digest(undoToken) : null,
      merchantKey(owner,business,doc.supplier), merchantKey(owner,business,charge.merchantName)]);
}

// Keep separate indexed lookups. A later link on either side supersedes undo,
// even when that later link has since been removed or moved to another business.
async function latest(manager: Store, owner: string, field: 'transaction_id' | 'document_id', id: number) {
  const [row] = await manager.query(
    // A rejected suggestion never changes a link or cancels an outstanding undo.
    "SELECT id,action FROM evidence_link_events WHERE owner_uid=? AND action<>'dismiss' AND " + field + '=? ORDER BY id DESC LIMIT 1 FOR UPDATE',
    [owner,id]);
  return row;
}

export async function hasUnresolvedUnlink(manager: Store, owner: string, transactionId: number, documentId: number): Promise<boolean> {
  // Recheck just this pair under the source locks. A different link on either
  // side invalidates undo, but must neither block a replacement nor clear this veto.
  if (!transactionId) return false; // A new cache-only payment has no link history.
  const [event] = await manager.query(
    "SELECT action FROM evidence_link_events WHERE owner_uid=? AND transaction_id=? AND document_id=? " +
    "AND action<>'dismiss' ORDER BY id DESC LIMIT 1 FOR UPDATE",
    [owner, transactionId, documentId]);
  return event?.action === 'unlink';
}

export async function lockUndo(manager: Store, owner: string, business: string, transactionId: number,
  documentId: number, undoToken: string): Promise<{ previous: string; reason: string }> {
  const payment = await latest(manager, owner, 'transaction_id', transactionId);
  const document = await latest(manager, owner, 'document_id', documentId);
  if (payment?.action === 'unlink' && payment.id === document?.id && undoToken) {
    const [row] = await manager.query(
      'SELECT previous_link AS previous, reason FROM evidence_link_events WHERE id=? AND owner_uid=? ' +
      'AND business_number=? AND transaction_id=? AND document_id=? AND undo_hash=? ' +
      'AND created_at >= CURRENT_TIMESTAMP(3) - INTERVAL 10 SECOND FOR UPDATE',
      [payment.id,owner,business,transactionId,documentId,digest(undoToken)]);
    if (row) return {previous:row.previous, reason:row.reason};
  }
  throw new ConflictException('חלף הזמן לביטול הניתוק או שהשיוך השתנה');
}
