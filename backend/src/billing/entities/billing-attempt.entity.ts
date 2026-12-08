import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Documents } from '../../documents/documents.entity';
import {
  BillingAttemptStatus,
  BillingAttemptTrigger,
  BillingChargeMode,
} from '../enums/billing.enums';
import { BillingObligation } from './billing-obligation.entity';
import { PaymentMethod } from './payment-method.entity';
import { SubscriptionPlan } from './subscription-plan.entity';
import { BillingEvent } from './billing-event.entity';
import type { BillingPayerSnapshot } from '../services/billing-payer-profile.service';

@Entity('billing_attempt')
@Index('ux_billing_attempt_number', ['obligationId', 'attemptNumber'], {
  unique: true,
})
@Index('ux_billing_attempt_external_uniq', ['cardcomExternalUniqTranId'], {
  unique: true,
})
@Index('ux_billing_attempt_low_profile', ['cardcomLowProfileId'], {
  unique: true,
})
@Index('ux_billing_attempt_receipt', ['receiptDocId'], { unique: true })
@Index('ix_billing_attempt_status_action', ['status', 'nextActionAt'])
@Index('ix_billing_attempt_lease_status', ['leaseExpiresAt', 'status'])
@Index('ix_billing_attempt_obligation_status', ['obligationId', 'status'])
@Index('ux_billing_attempt_request', ['requestId'], { unique: true })
@Index('ix_billing_attempt_refund_source', ['sourcePaymentEventId', 'operation', 'status'])
@Index('ix_billing_attempt_operation_action', ['operation', 'status', 'nextActionAt'])
@Index('ux_billing_attempt_refund_provider', ['providerTerminalRef', 'refundProviderTransactionId'], { unique: true })
// Cross-FK operation invariant is enforced by the dev migration's INSERT/UPDATE
// triggers: MySQL 8 rejects CHECK clauses on ON UPDATE CASCADE FK columns.
@Check('ck_billing_attempt_number', '`attempt_number` > 0')
@Check(
  'ck_billing_attempt_amounts',
  '`amount_agorot` >= 0 AND `amount_before_vat_agorot` >= 0 AND `vat_amount_agorot` >= 0 AND `amount_before_vat_agorot` + `vat_amount_agorot` = `amount_agorot`',
)
export class BillingAttempt {
  @Column({ type: 'enum', enum: ['CHARGE', 'REFUND'], default: 'CHARGE' })
  operation: 'CHARGE' | 'REFUND';

  @Column({ name: 'source_payment_event_id', type: 'int', nullable: true })
  sourcePaymentEventId: number | null;

  @ManyToOne(() => BillingEvent, { nullable: true, onDelete: 'RESTRICT', onUpdate: 'CASCADE' })
  @JoinColumn({ name: 'source_payment_event_id', foreignKeyConstraintName: 'fk_billing_attempt_refund_source' })
  sourcePaymentEvent: BillingEvent | null;

  @Column({ name: 'request_id', type: 'varchar', length: 36, collation: 'utf8mb4_bin', nullable: true })
  requestId: string | null;

  @Column({ name: 'requested_by_firebase_id', type: 'varchar', length: 255, nullable: true })
  requestedByFirebaseId: string | null;

  @Column({ name: 'refund_reason', type: 'varchar', length: 500, nullable: true })
  refundReason: string | null;

  @Column({ name: 'refund_provider_transaction_id', type: 'varchar', length: 128, nullable: true,
    asExpression: "CASE WHEN `operation` = 'REFUND' THEN `cardcom_transaction_id` ELSE NULL END",
    generatedType: 'STORED', insert: false, update: false })
  refundProviderTransactionId: string | null;
  @PrimaryGeneratedColumn()
  id: number;

  /** Primary debt for owner routing/numbering; full membership is in the link table. */
  @Column({ name: 'obligation_id', type: 'int', nullable: true })
  obligationId: number | null;

  @ManyToOne(() => BillingObligation, (obligation) => obligation.attempts, {
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  })
  @JoinColumn({
    name: 'obligation_id',
    foreignKeyConstraintName: 'fk_billing_attempt_obligation',
  })
  obligation: BillingObligation;

  @Column({ name: 'attempt_number', type: 'int' })
  attemptNumber: number;

  @Column({ type: 'enum', enum: BillingAttemptTrigger })
  trigger: BillingAttemptTrigger;

  @Column({ name: 'charge_mode', type: 'enum', enum: BillingChargeMode })
  chargeMode: BillingChargeMode;

  @Column({
    type: 'enum',
    enum: BillingAttemptStatus,
    default: BillingAttemptStatus.CREATED,
  })
  status: BillingAttemptStatus;

  @Column({
    name: 'payment_method_id',
    type: 'int',
    nullable: true,
    default: null,
  })
  paymentMethodId: number | null;

  @ManyToOne(() => PaymentMethod, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  })
  @JoinColumn({
    name: 'payment_method_id',
    foreignKeyConstraintName: 'fk_billing_attempt_payment_method',
  })
  paymentMethod: PaymentMethod | null;

  /** CardCom ExternalUniqTranId: opaque, immutable and limited by the provider to 25 chars. */
  @Column({
    name: 'cardcom_external_uniq_tran_id',
    type: 'varchar',
    length: 25,
    update: false,
  })
  cardcomExternalUniqTranId: string;

  @Column({
    name: 'cardcom_low_profile_id',
    type: 'varchar',
    length: 255,
    nullable: true,
    default: null,
  })
  cardcomLowProfileId: string | null;

  /** Exact CardCom-hosted URL returned for this LowProfile attempt. */
  @Column({
    name: 'hosted_payment_url',
    type: 'varchar',
    length: 2048,
    nullable: true,
    default: null,
  })
  /** Legacy schema column; fresh checkout never stores or reuses a URL. */
  hostedPaymentUrl: string | null;

  /** Provider terminal context; pairs with transaction id during reconciliation. */
  @Column({
    name: 'provider_terminal_ref',
    type: 'varchar',
    length: 100,
    nullable: true,
    default: null,
  })
  providerTerminalRef: string | null;

  @Column({
    name: 'cardcom_transaction_id',
    type: 'varchar',
    length: 128,
    nullable: true,
    default: null,
  })
  cardcomTransactionId: string | null;

  @Column({
    name: 'provider_response_code',
    type: 'int',
    nullable: true,
    default: null,
  })
  providerResponseCode: number | null;

  @Column({
    name: 'provider_description',
    type: 'varchar',
    length: 500,
    nullable: true,
    default: null,
  })
  providerDescription: string | null;

  @Column({ name: 'payer_profile_version', type: 'int', nullable: true })
  payerProfileVersion: number | null;

  @Column({ name: 'payer_profile_snapshot', type: 'json', nullable: true })
  payerProfileSnapshot: BillingPayerSnapshot | null;

  @Column({
    name: 'failure_category',
    type: 'varchar',
    length: 64,
    nullable: true,
    default: null,
  })
  failureCategory: string | null;

  @Column({ name: 'plan_id', type: 'int', nullable: true })
  planId: number | null;

  @ManyToOne(() => SubscriptionPlan, {
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  })
  @JoinColumn({
    name: 'plan_id',
    foreignKeyConstraintName: 'fk_billing_attempt_plan',
  })
  plan: SubscriptionPlan;

  @Column({ name: 'amount_agorot', type: 'int' })
  amountAgorot: number;

  @Column({ name: 'amount_before_vat_agorot', type: 'int' })
  amountBeforeVatAgorot: number;

  @Column({ name: 'vat_amount_agorot', type: 'int' })
  vatAmountAgorot: number;

  @Column({ type: 'char', length: 3, default: 'ILS' })
  currency: string;

  @Column({
    name: 'receipt_doc_id',
    type: 'int',
    nullable: true,
    default: null,
  })
  receiptDocId: number | null;

  @ManyToOne(() => Documents, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  })
  @JoinColumn({
    name: 'receipt_doc_id',
    foreignKeyConstraintName: 'fk_billing_attempt_receipt',
  })
  receipt: Documents | null;

  @Column({
    name: 'lease_owner',
    type: 'varchar',
    length: 191,
    nullable: true,
    default: null,
  })
  leaseOwner: string | null;

  @Column({
    name: 'lease_expires_at',
    type: 'datetime',
    nullable: true,
    default: null,
  })
  leaseExpiresAt: Date | null;

  @Column({ name: 'state_version', type: 'int', default: 0 })
  stateVersion: number;

  @Column({
    name: 'next_action_at',
    type: 'datetime',
    nullable: true,
    default: null,
  })
  nextActionAt: Date | null;

  @Column({
    name: 'unknown_since',
    type: 'datetime',
    nullable: true,
    default: null,
  })
  unknownSince: Date | null;

  @Column({
    name: 'submitted_at',
    type: 'datetime',
    nullable: true,
    default: null,
  })
  submittedAt: Date | null;

  @Column({
    name: 'captured_at',
    type: 'datetime',
    nullable: true,
    default: null,
  })
  capturedAt: Date | null;

  @Column({
    name: 'completed_at',
    type: 'datetime',
    nullable: true,
    default: null,
  })
  completedAt: Date | null;

  @Column({ name: 'reconciliation_attempts', type: 'int', default: 0 })
  reconciliationAttempts: number;

  @Column({
    name: 'last_reconciled_at',
    type: 'datetime',
    nullable: true,
    default: null,
  })
  lastReconciledAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
