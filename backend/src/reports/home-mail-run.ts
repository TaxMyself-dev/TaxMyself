import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';

const runIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function parseHomeMailRunIds(value: string) {
  if (typeof value !== 'string' || value.length > 3700) throw new BadRequestException('ייבוא לא תקין');
  const ids = [...new Set(value.split(','))];
  if (!ids.length || ids.length > 100 || ids.some(id => !runIdPattern.test(id)))
    throw new BadRequestException('ייבוא לא תקין');
  return ids;
}

export async function readHomeMailRun(db: DataSource, owner: string, userIndex: number, business: string, ids: string[]) {
  const placeholders = ids.map(() => '?').join(',');
  const runs: { id: string; pull: string; processing: string; error: string | null }[] = await db.query(
    `SELECT id, pull_state AS pull, processing_state AS processing, error_code AS error
       FROM email_import_runs
      WHERE firebase_id=? AND id IN (${placeholders}) AND pull_state NOT LIKE 'DIAGNOSTIC%'`,
    [owner, ...ids],
  );
  if (!runs.length) return null;
  const ownedIds = runs.map(run => run.id);
  const ownedArgs = ownedIds.map(() => '?').join(',');
  const rows: {
    importId: number; documentId: number | null; name: string; amount: string | number | null;
    currency: string; workState: string; decision: string | null; documentStatus: string | null; matched: string | number;
    subIndex: number | null; hasFile: number | string; analysisState: string | null;
  }[] = await db.query(
    `SELECT i.id AS importId, d.id AS documentId, d.sub_index AS subIndex,
            (i.drive_file_id IS NOT NULL) AS hasFile,
            CASE WHEN i.email_work_state='AI_QUEUED' THEN (
              SELECT j.state FROM document_processing_jobs j
               WHERE j.owner=i.firebase_id AND j.business=i.business_number AND j.drive_file_id=i.drive_file_id
                 AND j.purpose='GMAIL'
               ORDER BY j.sequence DESC LIMIT 1
            ) ELSE NULL END AS analysisState,
            COALESCE(NULLIF(d.supplier,''), i.filename) AS name, d.amount, COALESCE(d.currency,'ILS') AS currency,
            i.email_work_state AS workState, i.email_decision AS decision, d.status AS documentStatus, (s.id IS NOT NULL) AS matched
       FROM imported_documents i
       LEFT JOIN extracted_document d
         -- These imported columns can use a different collation from extracted_document.
         ON d.drive_file_id=i.drive_file_id COLLATE utf8mb4_unicode_ci
         AND d.user_id=? AND d.business_number=i.business_number COLLATE utf8mb4_unicode_ci
         AND d.deleted_at IS NULL AND d.source='EMAIL'
       LEFT JOIN extracted_document partner
         ON partner.id=d.paired_with_document_id AND partner.paired_with_document_id=d.id
         AND partner.user_id=d.user_id AND partner.business_number=d.business_number
         AND partner.deleted_at IS NULL AND partner.status <> 'rejected'
       LEFT JOIN slim_transactions s
         ON s.id=COALESCE(d.matched_transaction_id,partner.matched_transaction_id)
         AND d.status <> 'rejected'
         AND (s.matched_document_id=d.id OR (d.status='attached' AND d.matched_transaction_id=s.id)
              OR (s.matched_document_id=partner.id AND partner.matched_transaction_id=s.id))
         AND s.userId=i.firebase_id AND s.businessNumber=i.business_number
       WHERE i.firebase_id=? AND i.business_number=?
         AND i.email_work_state NOT IN ('STAGING','REPLACED','DELETED')
         AND COALESCE(i.email_decision,'') <> 'NOT_ACCOUNTING'
         AND (i.email_run_id IN (${ownedArgs}) OR EXISTS (
           SELECT 1 FROM email_import_items item
            WHERE item.imported_document_id=i.id AND item.run_id IN (${ownedArgs})
         ))
       ORDER BY i.id DESC,d.id DESC`,
    [userIndex, owner, business, ...ownedIds, ...ownedIds],
  );
  return {
    ids: ownedIds,
    scanning: runs.some(run => ['RUNNING', 'RETRY'].includes(run.pull)),
    delayed: runs.some(run => run.pull === 'RETRY'),
    active: runs.some(run => run.error !== 'USER_CANCELLED' && run.pull !== 'FAILED' &&
      (['RUNNING', 'RETRY'].includes(run.pull) || ['RUNNING', 'WAITING'].includes(run.processing))),
    attention: runs.some(run => run.error === 'USER_CANCELLED' ||
      ['FAILED', 'PARTIAL', 'CANCELLED'].includes(run.pull) || run.processing === 'ATTENTION'),
    documents: rows.map(row => ({
      key: row.importId + ':' + (row.subIndex ?? 0),
      importId: row.importId,
      id: row.documentId,
      name: row.name,
      amount: row.amount == null ? null : Number(row.amount),
      currency: row.currency,
      state: Number(row.matched) === 1 ? 'matched' as const
        : row.documentStatus === 'approved' ? 'unmatched' as const
        : row.workState === 'AWAITING_APPROVAL'
          ? row.decision === 'UNCERTAIN' ? 'attention' as const : 'unmatched' as const
        : ['PASSWORD_REQUIRED','WORK_BLOCKED','BLOCKED_INVALID','BLOCKED_LIMIT','DELETE_BLOCKED','DELETE_UNCONFIRMED','LEGACY'].includes(row.workState)
          || ['BLOCKED','FAILED','UNKNOWN','PASSWORD_REQUIRED'].includes(row.analysisState)
          ? 'attention' as const : 'processing' as const,
      stage: ['MOVE_PROCESSED', 'ROUTING_PENDING'].includes(row.workState) ? 'matching' as const
        : ['RESULT_SAVED', 'COMPLETING'].includes(row.analysisState) || row.workState === 'RESULT_SAVED' ? 'saving' as const
        : row.workState === 'AI_IN_FLIGHT' || ['PREPARING', 'IN_FLIGHT'].includes(row.analysisState)
          ? 'analyzing' as const : 'queued' as const,
      hasFile: Number(row.hasFile) === 1,
    })),
  };
}
