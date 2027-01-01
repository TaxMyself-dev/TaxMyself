import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { DocumentType } from '../enum';

export interface DocumentDraftPayload {
  docData: Record<string, any>;
  linesData: Record<string, any>[];
  paymentData: Record<string, any>[];
}

/** Mutable working documents have no official number, files or journal entries. */
@Entity('document_draft')
@Index('ix_document_draft_owner_business_status_updated', ['ownerFirebaseId', 'businessNumber', 'status', 'updatedAt'])
export class DocumentDraft {
  @PrimaryGeneratedColumn() id: number;
  @Column({ length: 128 }) ownerFirebaseId: string;
  @Column({ length: 50 }) businessNumber: string;
  @Column({ type: 'enum', enum: DocumentType }) docType: DocumentType;
  @Column({ type: 'json' }) payload: DocumentDraftPayload;
  @Column({ type: 'json', nullable: true }) editorState: Record<string, any> | null;
  @Column({ type: 'int', default: 1 }) schemaVersion: number;
  @Column({ type: 'int', default: 1 }) version: number;
  @Column({ type: 'varchar', length: 16, default: 'ACTIVE' }) status: 'ACTIVE' | 'CONSUMED' | 'ALLOC_WAIT' | 'ALLOC_HELD';
  @Column({ type: 'varchar', length: 16, default: 'USER' }) source: 'USER' | 'AGENT';
  @Column({ length: 128 }) createdBy: string;
  @Column({ length: 128 }) updatedBy: string;
  @Column({ type: 'int', nullable: true }) documentId: number | null;
  @CreateDateColumn({ type: 'datetime', precision: 6 }) createdAt: Date;
  @UpdateDateColumn({ type: 'datetime', precision: 6 }) updatedAt: Date;
}
