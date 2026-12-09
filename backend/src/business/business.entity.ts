import type { TransferDetails } from '../documents/transfer-details';
import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, Index } from 'typeorm';
import { BusinessType, BusinessFieldType, BusinessProprietorRole, TaxReportingType, VATReportingType } from 'src/enum';


// Named explicitly per the schema-drift convention. Nullable column — MySQL
// allows multiple NULLs under a UNIQUE index, so number-less businesses are fine.
@Entity('business')
@Index('ux_business_number', ['businessNumber'], { unique: true })
export class Business {
  @Column({ type: 'json', nullable: true })
  transferDetails: TransferDetails | null;

  @Column({ type: 'varchar', length: 255, nullable: true, default: null })
  logoPath: string | null;


  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  firebaseId: string;

  @Column({
    type: 'enum',
    enum: BusinessProprietorRole,
    enumName: 'BusinessProprietorRole',
    default: BusinessProprietorRole.PRIMARY,
  })
  proprietorRole: BusinessProprietorRole;

  @Column({ type: 'varchar', nullable: true, default: null })
  businessName: string | null;

  // Business-model taxonomy (service/retail/contracting) — Form 6111
  // reference-card project, Phase 3 Step 1 (2026-08-17; independent of the
  // categories-redesign master plan under docs/redesign/, same as the rest
  // of this project). Converted from a freeform varchar (never captured by
  // any live flow — only the demo-data seed wrote it) to a controlled enum,
  // same pattern as businessType/vatReportingType/taxReportingType below.
  // Column converted + every existing row backfilled to SERVICE_PROVIDER via
  // backend/scripts/migrations/2026-08-17_convert-business-field-to-enum.js.
  // No catalog/chartOwnerKey scoping reads this yet; that's a later,
  // separate Phase 3 step.
  @Column({
    type: 'enum',
    enum: BusinessFieldType,
    enumName: 'BusinessFieldType',
    nullable: true,
    default: BusinessFieldType.SERVICE_PROVIDER
  })
  businessField: BusinessFieldType | null;

  @Column({ type: 'varchar', nullable: true, default: null })
  businessNumber: string | null;

  @Column({ type: 'varchar', nullable: true, default: null })
  businessAddress: string | null;

  @Column({ type: 'varchar', nullable: true, default: null })
  businessPhone: string | null;

  @Column({ type: 'varchar', nullable: true, default: null })
  businessEmail: string | null;

  @Column({
    type: 'enum',
    enum: BusinessType,
    enumName: 'BusinessType',
    nullable: true,
    default: BusinessType.EXEMPT
  })
  businessType: BusinessType | null;

  @Column({ type: 'boolean', nullable: true, default: null })
  businessInventory: boolean | null;

  @Column({ type: 'date', nullable: true, default: null })
  businessDate: Date | null;

  @Column({
    type: 'enum',
    enum: VATReportingType,
    enumName: 'VATReportingType',
    nullable: true,
    default: VATReportingType.NOT_REQUIRED
  })
  vatReportingType: VATReportingType | null;
  
  @Column({
    type: 'enum',
    enum: TaxReportingType,
    enumName: 'TaxReportingType',
    nullable: true,
    default: TaxReportingType.DUAL_MONTH_REPORT
  })
  taxReportingType: TaxReportingType | null;

  @Column({ type: 'boolean', nullable: true, default: false })
  nationalInsRequired: boolean | null;

  /** אחוז מקדמות מס הכנסה (משתנה בין עסק לעסק) */
  @Column({ type: 'decimal', precision: 5, scale: 2, nullable: true, default: null })
  advanceTaxPercent: number | null;

  // TEMPORARY SHARED-DEV COMPATIBILITY (KT-064): older active branches still
  // select these columns through their Business metadata. The new SHAAM code
  // never reads or writes them; select:false prevents accidental use here.
  // Remove these properties and the DB columns together at the pre-push gate.
  @Column({ type: 'varchar', nullable: true, default: null, select: false })
  shaamAccessToken: string | null;

  @Column({ type: 'varchar', nullable: true, default: null, select: false })
  shaamAccessTokenExp: string | null;

  @Column({ type: 'varchar', nullable: true, default: null, select: false })
  shaamRefreshToken: string | null;

  /**
   * When this business was added to the app. Used as the lower bound for
   * auto-generating recurring tasks/workflows so historical periods don't
   * appear before the business existed in the system.
   * Existing rows get NOW() at schema-apply time (TypeORM default for
   * @CreateDateColumn) — they won't auto-backfill historical periods. To
   * backfill an existing business, set this column to a past date.
   */
  @CreateDateColumn()
  createdAt: Date;

  // @Column({ type: 'varchar', nullable: true, default: null })
  // bankBeneficiary: string | null;

  // @Column({ type: 'varchar', nullable: true, default: null })
  // bankName: string | null;

  // @Column({ type: 'varchar', nullable: true, default: null })
  // bankBranch: string | null;

  // @Column({ type: 'varchar', nullable: true, default: null })
  // bankAccount: string | null;

  // @Column({ type: 'varchar', nullable: true, default: null })
  // bankIban: string | null;

  // Google Drive folder id for this business — created lazily on first sync.
  // Parent folder is the user's root Drive folder (user.drive_folder_id).
  @Column({ name: 'drive_folder_id', type: 'varchar', length: 255, nullable: true, default: null })
  driveFolderId: string | null;

  // Two fixed sub-folders under driveFolderId. Populated by
  // UsersService.provisionDriveStructure() on signup/business-create, and by
  // the admin backfill endpoint for existing businesses. Files dropped into
  // `inbox/` are picked up by the automatic OCR sweep; OK files move to
  // `processed/`.
  @Column({ name: 'drive_inbox_folder_id', type: 'varchar', length: 255, nullable: true, default: null })
  driveInboxFolderId: string | null;

  @Column({ name: 'drive_processed_folder_id', type: 'varchar', length: 255, nullable: true, default: null })
  driveProcessedFolderId: string | null;
}
