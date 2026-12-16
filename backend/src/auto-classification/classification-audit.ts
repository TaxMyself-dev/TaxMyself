import { DataSource, EntityManager } from 'typeorm';

interface ClassificationAuditEvent {
  owner: string;
  runId: string;
  business?: string;
  event: 'requested' | 'rejected' | 'queued' | 'started' | 'finished' | 'superseded' | 'outcome';
  transactionId?: number;
  outcome?: string;
  subCategoryId?: number;
  elapsedMs?: number;
}

export async function appendClassificationAudit(
  db: DataSource | EntityManager,
  record: ClassificationAuditEvent,
): Promise<void> {
  await db.query(
    `INSERT INTO agent_auto_audit_events
       (owner_uid,run_id,business_number,event,transaction_id,outcome,sub_category_id,elapsed_ms)
     VALUES (?,?,?,?,?,?,?,?)`,
    [
      record.owner, record.runId, record.business ?? null, record.event,
      record.transactionId ?? null, record.outcome ?? null, record.subCategoryId ?? null,
      record.elapsedMs === undefined ? null : Math.round(record.elapsedMs),
    ],
  );
}
