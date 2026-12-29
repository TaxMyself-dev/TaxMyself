import { DataSource, EntityManager } from 'typeorm';
import type { AppliedAutomaticRule } from '../transactions/transaction-processing.service';

interface ClassificationDecisionSnapshot {
  label: 'business' | 'private' | 'technical' | 'clarification' | null;
  reason: string;
  question: string | null;
  source: 'model' | 'rule' | 'system';
  modelPurpose?: 'business' | 'private' | 'mixed' | 'clarify';
  modelReason?: string;
  modelQuestion?: string;
  rule?: AppliedAutomaticRule;
}

interface ClassificationAuditEvent {
  owner: string;
  runId: string;
  business?: string;
  event: 'requested' | 'rejected' | 'queued' | 'started' | 'finished' | 'superseded' | 'outcome';
  transactionId?: number;
  outcome?: string;
  subCategoryId?: number;
  elapsedMs?: number;
  decision?: ClassificationDecisionSnapshot;
}

export async function appendClassificationAudit(
  db: DataSource | EntityManager,
  record: ClassificationAuditEvent,
): Promise<void> {
  await db.query(
    `INSERT INTO agent_auto_audit_events
       (owner_uid,run_id,business_number,event,transaction_id,outcome,sub_category_id,elapsed_ms,decision_json)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      record.owner, record.runId, record.business ?? null, record.event,
      record.transactionId ?? null, record.outcome ?? null, record.subCategoryId ?? null,
      record.elapsedMs === undefined ? null : Math.round(record.elapsedMs),
      record.decision ? JSON.stringify(record.decision) : null,
    ],
  );
}
