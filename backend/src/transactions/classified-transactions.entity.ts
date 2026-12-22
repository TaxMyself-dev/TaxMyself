import { ExpenseNecessity, ExpenseReportScope } from 'src/enum';
import {
    Entity,
    Column,
    PrimaryGeneratedColumn,
    Index,
    CreateDateColumn,
    UpdateDateColumn,
} from 'typeorm'

/**
 * Stores smart classification rules.
 *
 * transactionName = the merchant identifier used for rule matching.
 * Multiple rules for the same merchant are allowed when their smart-matching
 * conditions (commentPattern, sum range, date range) differ.
 *
 * Rule precedence (deterministic):
 *   1. Filter rules that fully match the transaction.
 *   2. Score each matched rule (+1 per condition defined: commentPattern,
 *      sum range, date range). Higher score wins.
 *   3. Tie-break: newest updatedAt wins.
 */
@Entity()
@Index('IDX_rule_user_bill_merchant', ['userId', 'billId', 'transactionName'])
export class ClassifiedTransactions {
  @Column({ type: 'varchar', length: 10, nullable: true })
  createdBySource: 'USER' | 'SYSTEM' | null;
  @Column({ type: 'varchar', length: 10, nullable: true })
  updatedBySource: 'USER' | 'SYSTEM' | null;

  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  userId: string;

  /** Merchant identifier used for rule matching. */
  @Column()
  transactionName: string;

  @Column({ type: 'int' })
  billId: number;

  @Column()
  category: string;

  @Column()
  subCategory: string;

  @Column({ type: 'enum', enum: ExpenseNecessity, default: ExpenseNecessity.IMPORTANT })
  necessity: ExpenseNecessity;

  @Column()
  isExpense: boolean;

  @Column()
  isRecognized: boolean;

  /** Explicit private treatment, independent of the subcategory’s tax eligibility. */
  @Column({ type: 'boolean', default: false })
  privateOverride: boolean;

  @Column()
  vatPercent: number;

  @Column()
  taxPercent: number;

  @Column()
  isEquipment: boolean;

  @Column()
  reductionPercent: number;

  /** Carried onto slim/cache/Expense so rule-classified txs get the right scope. */
  @Column({ type: 'enum', enum: ExpenseReportScope, default: ExpenseReportScope.PNL })
  reportScope: ExpenseReportScope;

  @Column({ type: 'date', nullable: true, default: null })
  startDate: Date | null;

  @Column({ type: 'date', nullable: true, default: null })
  endDate: Date | null;

  @Column('decimal', { precision: 10, scale: 2, nullable: true, default: null })
  minAbsSum: number | null;

  @Column('decimal', { precision: 10, scale: 2, nullable: true, default: null })
  maxAbsSum: number | null;

  @Column({ nullable: true, default: null })
  commentPattern: string | null;

  @Column({
    type: 'enum',
    enum: ['equals', 'contains'],
    default: 'equals',
  })
  commentMatchType: 'equals' | 'contains';

  /**
   * Optional override of the bill's default business attribution. When set,
   * matching transactions are attributed to this business instead of the one
   * derived from the bill's source. Null = no override (use bill default).
   */
  @Column({ type: 'varchar', nullable: true, default: null })
  businessNumber: string | null;

  /** Used as tie-breaker in rule selection: newest updatedAt wins. */
  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  /**
   * Nullable pointer at sub_category.id (D6/Phase 3.1) — display-only, no
   * DB FK constraint (same no-real-FK precedent as Supplier.subCategoryId).
   * Backfilled by name within scope in Phase 3.5; unmatched -> stays NULL.
   */
  @Column({ type: 'int', nullable: true, default: null })
  subCategoryId: number | null;

}
