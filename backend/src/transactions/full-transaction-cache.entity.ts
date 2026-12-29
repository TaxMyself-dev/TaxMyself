import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Source } from './source.entity';
import { ReportPeriodLabel, ExpenseReportScope } from 'src/enum';
import { ClassificationType } from './enums/classification-type.enum';

@Entity('full_transactions_cache')
@Index('UQ_cache_user_external', ['userId', 'externalTransactionId'], { unique: true })
@Index('IDX_cache_userId', ['userId'])
@Index('IDX_cache_billId', ['billId'])
@Index('IDX_cache_transactionDate', ['transactionDate'])
export class FullTransactionCache {
  @Column({type:'varchar',length:10,nullable:true})
  classificationSource: 'USER' | 'SYSTEM' | null;
  @Column({ name: 'sub_category_id', type: 'int', nullable: true })
  subCategoryId: number | null;


  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar' })
  externalTransactionId: string;

  @Column({ type: 'varchar' })
  userId: string;

  @Column({ type: 'int', nullable: true, default: null })
  billId: number | null;

  @Column({ type: 'varchar', nullable: true, default: null })
  billName: string | null;

  @Column({ type: 'varchar', nullable: true, default: null })
  businessNumber: string | null;

  @Column({ type: 'varchar' })
  merchantName: string;

  // TEXT (not varchar/255): Feezback card transactionDetails / bank
  // remittanceInformationUnstructured can exceed 255 chars. MySQL TEXT
  // columns cannot have an explicit DEFAULT, so only `nullable` is set.
  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column('date')
  transactionDate: Date;

  @Column({ type: 'date', nullable: true })
  purchaseDate?: Date | null;

  @Column({ type: 'date', nullable: true })
  chargeDate?: Date | null;

  @Column({ type: 'int', unsigned: true, nullable: true })
  installmentNumber?: number | null;

  @Column({ type: 'int', unsigned: true, nullable: true })
  installmentCount?: number | null;

  /** Source-scoped hint only. Some issuers use a different ID per payment. */
  @Column({ type: 'char', length: 64, nullable: true })
  installmentSeriesKey?: string | null;

  @Column({ type: 'date', nullable: true, default: null })
  paymentDate: Date | null;

  @Column({ type: 'varchar', nullable: true, default: null })
  paymentIdentifier: string | null;

  @Column({ type: 'int', nullable: true })
  sourceRecordId: number | null;

  @ManyToOne(() => Source, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sourceRecordId', foreignKeyConstraintName: 'FK_cache_source_record' })
  source: Source | null;

  @Column('decimal', { precision: 10, scale: 2 })
  amount: number;

  @Column({ type: 'varchar', length: 3, nullable: true, default: 'ILS' })
  currency: string | null;

  /** Purchase amount and currency supplied separately by the payment provider. */
  @Column('decimal', { precision: 12, scale: 2, nullable: true })
  originalAmount?: number | null;

  @Column({ type: 'varchar', length: 3, nullable: true })
  originalCurrency?: string | null;

  /**
   * `|amount| * fxRateToIls`, stamped at sync time for non-ILS rows. Used by
   * the תזרים column renderer (shown in parentheses below the original) and
   * by the confirm-to-expense path (`Expense.sum = ilsAmount`). Null for
   * ILS rows (callers fall back to `amount`) and for non-ILS rows whose
   * BOI rate couldn't be fetched at sync time.
   */
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true, default: null })
  ilsAmount: number | null;

  /** The FX rate used to compute `ilsAmount`. Null for ILS rows. */
  @Column({ type: 'decimal', precision: 12, scale: 6, nullable: true, default: null })
  fxRateToIls: number | null;

  @Column({ type: 'varchar', nullable: true, default: null })
  category: string | null;

  @Column({ type: 'varchar', nullable: true, default: null })
  subCategory: string | null;

  @Column({ type: 'boolean', default: false })
  isRecognized: boolean;

  /** Projection of the slim decision, including deduplicated provider IDs. */
  @Column({ type: 'boolean', default: false })
  privateOverride: boolean;

  @Column({ type: 'int', default: 0 })
  vatPercent: number;

  @Column({ type: 'int', default: 0 })
  taxPercent: number;

  @Column({ type: 'boolean', default: false })
  isEquipment: boolean;

  @Column({ type: 'int', default: 0 })
  reductionPercent: number;

  @Column({
    type: 'varchar',
    nullable: true,
    default: null,
  })
  vatReportingDate: ReportPeriodLabel | null;

  /** Mirror of SlimTransaction.annualReportingYear for the cache read path. */
  @Column({ type: 'int', nullable: true, default: null })
  annualReportingYear: number | null;

  /** Mirror of SlimTransaction.isLocked — surfaced here for the read path. */
  @Column({ type: 'boolean', default: false })
  isLocked: boolean;

  @Column({ type: 'boolean', default: false })
  confirmed: boolean;

  @Column({
    type: 'enum',
    enum: ClassificationType,
    nullable: true,
    default: null,
  })
  classificationType: ClassificationType | null;

  /** Mirror of the slim/rule report scope — surfaced for the read path. */
  @Column({ type: 'enum', enum: ExpenseReportScope, default: ExpenseReportScope.PNL })
  reportScope: ExpenseReportScope;
}
