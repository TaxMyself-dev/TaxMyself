import { Column, Entity, PrimaryColumn } from 'typeorm';
/** Durable replay ledger; written atomically with its customer/draft mutation. */
@Entity('agent_document_operation')
export class AgentDocumentOperation {
  @PrimaryColumn({ length: 64 }) id: string;
  @Column({ type: 'json' }) result: { fingerprint: string; value?: any };
}
