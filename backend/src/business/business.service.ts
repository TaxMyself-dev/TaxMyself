import { normalizeTransferDetails } from '../documents/transfer-details';
import { UpdateBusinessDto } from './dtos/update-business.dto';
import { DocumentType } from 'src/enum';
import { BadRequestException, ConflictException, forwardRef, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Business } from './business.entity';
import { User } from '../users/user.entity';
import { EntityManager, Repository } from 'typeorm';
import { UsersService } from 'src/users/users.service';
import { BusinessProprietorRole, BusinessStatus, BusinessType, ExpenseApprovalStatus, isBusinessTypeAllowedForUser, isExemptBusinessType, VATReportingType } from 'src/enum';
import { SharedService } from 'src/shared/shared.service';
import { Expense } from 'src/expenses/expenses.entity';
import { JournalEntry } from 'src/bookkeeping/jouranl-entry.entity';
import { SlimTransaction } from 'src/transactions/slim-transaction.entity';
import { FullTransactionCache } from 'src/transactions/full-transaction-cache.entity';
import { Documents } from 'src/documents/documents.entity';


@Injectable()
export class BusinessService {
  private readonly logger = new Logger(BusinessService.name);

  constructor(
    @InjectRepository(Business)
    private businessRepo: Repository<Business>,
    @InjectRepository(Documents)
    private documentsRepo: Repository<Documents>,
    @Inject(forwardRef(() => UsersService))
    private readonly usersService: UsersService,
    private readonly sharedService: SharedService,
  ) { }


  // Fetch all businesses that belong to a specific user (by firebaseId)
  async getUserBusinesses(firebaseId: string): Promise<Business[]> {
    
    if (!firebaseId) {
      throw new Error('Firebase ID is missing in request');
    }

    // Fetch all businesses for this user
    const businesses = await this.businessRepo.find({
      where: { firebaseId },
      order: { id: 'ASC' },
    });
    
    return businesses;
  }


  async getBusinessByNumber(businessNumber: string, firebaseId?: string): Promise<Business | null> {
    const where: any = { businessNumber };
    if (firebaseId) {
      where.firebaseId = firebaseId;
    }
    
    return await this.businessRepo.findOne({ where });
  }

  async getBusinessById(id: number): Promise<Business | null> {
    return this.businessRepo.findOne({ where: { id } });
  }

  async updateBusiness(
    firebaseId: string,
    dto: UpdateBusinessDto,
  ): Promise<Business> {
    let business: Business | null;
    if (dto.id != null) {
      business = await this.businessRepo.findOne({ where: { id: dto.id, firebaseId } });
    } else if (dto.businessNumber != null && dto.businessNumber !== '') {
      business = await this.businessRepo.findOne({ where: { businessNumber: dto.businessNumber, firebaseId } });
    } else {
      throw new NotFoundException('Business id or businessNumber is required');
    }
    if (!business) {
      throw new NotFoundException('Business not found or not owned by user');
    }
    const previousBusinessNumber = business.businessNumber;
    if (dto.businessNumber !== undefined) {
      const requestedBusinessNumber = dto.businessNumber.trim();
      if (requestedBusinessNumber !== (business.businessNumber ?? '')) {
        if (requestedBusinessNumber) {
          const existingBusiness = await this.getBusinessByNumber(requestedBusinessNumber);
          if (existingBusiness && existingBusiness.id !== business.id) {
            throw new ConflictException(`עסק עם מספר ${requestedBusinessNumber} כבר קיים במערכת`);
          }
        }
        const hasIssuedDocuments = business.businessNumber
          ? await this.documentsRepo.exist({
              where: { issuerBusinessNumber: business.businessNumber },
            })
          : false;
        if (hasIssuedDocuments) {
          throw new ConflictException(
            'לא ניתן לשנות את מספר העסק משום שכבר הופקו מסמכים תחת המספר הנוכחי',
          );
        }
      }
      business.businessNumber = requestedBusinessNumber || null;
    }
    if (dto.businessType !== undefined) {
      await this.assertBusinessTypeAllowed(firebaseId, dto.businessType as BusinessType | null);
    }
    if (dto.proprietorRole !== undefined) {
      await this.assertProprietorRoleAllowed(firebaseId, dto.proprietorRole);
    }
    const previousBusinessType = business.businessType as BusinessType | null;
    const previousVatReportingType = business.vatReportingType;
    const nextBusinessType = (dto.businessType ?? business.businessType) as BusinessType | null;
    const requestedVatReportingType = (dto as any).vatReportingType as VATReportingType | undefined;
    const nextVatReportingType = this.resolveVatReportingType(
      nextBusinessType,
      requestedVatReportingType ?? business.vatReportingType,
    );
    if (dto.transferDetails !== undefined) {
      business.transferDetails = normalizeTransferDetails(DocumentType.TRANSACTION_INVOICE, dto.transferDetails);
    }
    if (dto.advanceTaxPercent !== undefined) business.advanceTaxPercent = dto.advanceTaxPercent;
    if (dto.proprietorRole !== undefined) business.proprietorRole = dto.proprietorRole;
    if (dto.businessName !== undefined) business.businessName = dto.businessName;
    if (dto.businessAddress !== undefined) business.businessAddress = dto.businessAddress;
    if (dto.businessPhone !== undefined) business.businessPhone = dto.businessPhone;
    if (dto.businessEmail !== undefined) business.businessEmail = dto.businessEmail;
    if (dto.businessType !== undefined) business.businessType = dto.businessType as any;
    if (dto.businessField !== undefined) business.businessField = dto.businessField as any;
    if (dto.businessType !== undefined || requestedVatReportingType !== undefined) {
      business.vatReportingType = nextVatReportingType;
    }
    if ((dto as any).taxReportingType !== undefined) business.taxReportingType = (dto as any).taxReportingType;
    if ((dto as any).nationalInsRequired !== undefined) business.nationalInsRequired = (dto as any).nationalInsRequired;
    const mustRebucketOpenPeriods =
      !isExemptBusinessType(nextBusinessType) &&
      nextBusinessType != null &&
      (previousBusinessType !== nextBusinessType || previousVatReportingType !== nextVatReportingType);
    const mustRekeyBusinessNumber =
      previousBusinessNumber != null &&
      business.businessNumber != null &&
      previousBusinessNumber !== business.businessNumber;

    if (!mustRebucketOpenPeriods && !mustRekeyBusinessNumber) return this.businessRepo.save(business);

    return this.businessRepo.manager.transaction(async (manager) => {
      const saved = await manager.getRepository(Business).save(business);
      if (mustRekeyBusinessNumber) {
        await this.rekeyBusinessNumberReferences(
          manager,
          previousBusinessNumber,
          saved.businessNumber!,
        );
      }
      if (mustRebucketOpenPeriods && saved.businessNumber) {
        await this.rebucketOpenVatPeriods(
          manager,
          firebaseId,
          saved.businessNumber,
          nextBusinessType,
          nextVatReportingType,
        );
      }
      return saved;
    });
  }

  /**
   * Business numbers are copied into domain rows rather than linked by a
   * foreign key. Once the document guard has established that the old number
   * was never used to issue an official document, move every remaining
   * reference atomically so workflows, tasks, expenses, counters and catalog
   * ownership do not remain orphaned under the old number.
   */
  private async rekeyBusinessNumberReferences(
    manager: EntityManager,
    previousBusinessNumber: string,
    nextBusinessNumber: string,
  ): Promise<void> {
    const columns: Array<{ tableName: string; columnName: string }> = await manager.query(`
      SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME NOT IN ('business', 'documents')
        AND LOWER(COLUMN_NAME) IN ('businessnumber', 'business_number', 'issuerbusinessnumber')
    `);

    for (const { tableName, columnName } of columns) {
      if (!/^[A-Za-z0-9_]+$/.test(tableName) || !/^[A-Za-z0-9_]+$/.test(columnName)) {
        this.logger.warn(`Unsafe business-number reference ${tableName}.${columnName}`);
        throw new ConflictException('לא ניתן לעדכן בבטחה את כל הרשומות של מספר העסק');
      }
      await manager.query(
        `UPDATE \`${tableName}\` SET \`${columnName}\` = ? WHERE \`${columnName}\` = ?`,
        [nextBusinessNumber, previousBusinessNumber],
      );
    }

    const chartOwnerColumns: Array<{ tableName: string; columnName: string }> = await manager.query(`
      SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND LOWER(COLUMN_NAME) = 'chartownerkey'
    `);
    const previousChartOwnerKey = `CLIENT_${previousBusinessNumber}`;
    const nextChartOwnerKey = `CLIENT_${nextBusinessNumber}`;
    for (const { tableName, columnName } of chartOwnerColumns) {
      if (!/^[A-Za-z0-9_]+$/.test(tableName) || !/^[A-Za-z0-9_]+$/.test(columnName)) {
        this.logger.warn(`Unsafe chart-owner reference ${tableName}.${columnName}`);
        throw new ConflictException('לא ניתן לעדכן בבטחה את כל הרשומות של מספר העסק');
      }
      await manager.query(
        `UPDATE \`${tableName}\` SET \`${columnName}\` = ? WHERE \`${columnName}\` = ?`,
        [nextChartOwnerKey, previousChartOwnerKey],
      );
    }
  }

  /**
   * Re-labels only unreported/unlocked records when VAT cadence changes.
   * Expense and journal headers are changed in the same DB transaction so a
   * report can never observe the half-updated state that caused the incident.
   */
  private async rebucketOpenVatPeriods(
    manager: EntityManager,
    firebaseId: string,
    businessNumber: string,
    businessType: BusinessType,
    vatReportingType: VATReportingType,
  ): Promise<void> {
    const expenseRepo = manager.getRepository(Expense);
    const openExpenses = await expenseRepo.createQueryBuilder('expense')
      .where('CAST(expense.userId AS BINARY) = CAST(:firebaseId AS BINARY)', { firebaseId })
      .andWhere('CAST(expense.businessNumber AS BINARY) = CAST(:businessNumber AS BINARY)', { businessNumber })
      .andWhere('expense.approvalStatus = :approvalStatus', { approvalStatus: ExpenseApprovalStatus.APPROVED })
      .andWhere('COALESCE(expense.isReported, 0) = 0')
      .getMany();

    for (const expense of openExpenses) {
      const period = this.sharedService.buildReportPeriodLabel(
        businessType,
        vatReportingType,
        this.vatPeriodAnchor(expense.vatReportingDate, new Date(expense.date)),
      );
      expense.vatReportingDate = period as any;
      if (expense.journalEntryNumber != null) {
        await manager.getRepository(JournalEntry).createQueryBuilder()
          .update(JournalEntry)
          .set({ vatReportingPeriod: period })
          .where('entryNumber = :entryNumber', { entryNumber: expense.journalEntryNumber })
          .andWhere('CAST(issuerBusinessNumber AS BINARY) = CAST(:businessNumber AS BINARY)', { businessNumber })
          .andWhere('CAST(firebaseId AS BINARY) = CAST(:firebaseId AS BINARY)', { firebaseId })
          .execute();
      }
    }
    if (openExpenses.length > 0) await expenseRepo.save(openExpenses);

    const cacheRepo = manager.getRepository(FullTransactionCache);
    const openTransactions = await cacheRepo.createQueryBuilder('cache')
      .where('CAST(cache.userId AS BINARY) = CAST(:firebaseId AS BINARY)', { firebaseId })
      .andWhere('CAST(cache.businessNumber AS BINARY) = CAST(:businessNumber AS BINARY)', { businessNumber })
      .andWhere('cache.isLocked = false')
      .getMany();
    for (const transaction of openTransactions) {
      const period = this.sharedService.buildReportPeriodLabel(
        businessType,
        vatReportingType,
        this.vatPeriodAnchor(transaction.vatReportingDate, new Date(transaction.transactionDate)),
      );
      transaction.vatReportingDate = period;
      await manager.getRepository(SlimTransaction).createQueryBuilder()
        .update(SlimTransaction)
        .set({ vatReportingDate: period })
        .where('CAST(userId AS BINARY) = CAST(:firebaseId AS BINARY)', { firebaseId })
        .andWhere('externalTransactionId = :externalTransactionId', {
          externalTransactionId: transaction.externalTransactionId,
        })
        .andWhere('isLocked = false')
        .execute();
    }
    if (openTransactions.length > 0) await cacheRepo.save(openTransactions);
  }

  /**
   * Preserve a deliberate late-claim month while translating cadence. For a
   * bimonthly label we anchor on its ending month; converting it to monthly
   * therefore never moves the VAT claim earlier than the old filing period.
   */
  private vatPeriodAnchor(period: string | null | undefined, fallback: Date): Date {
    const monthly = period?.match(/^(\d{1,2})\/(\d{4})$/);
    if (monthly) return new Date(Date.UTC(Number(monthly[2]), Number(monthly[1]) - 1, 1));
    const bimonthly = period?.match(/^\d{1,2}-(\d{1,2})\/(\d{4})$/);
    if (bimonthly) return new Date(Date.UTC(Number(bimonthly[2]), Number(bimonthly[1]) - 1, 1));
    return fallback;
  }

  async createBusiness(
    firebaseId: string,
    dto?: {
      businessName?: string;
      proprietorRole?: BusinessProprietorRole;
      businessNumber?: string;
      businessAddress?: string;
      businessPhone?: string;
      businessEmail?: string;
      businessType?: string;
      businessField?: string;
      advanceTaxPercent?: number;
      vatReportingType?: string;
    },
  ): Promise<Business> {
    if (dto?.businessType !== undefined) {
      await this.assertBusinessTypeAllowed(firebaseId, dto.businessType as BusinessType | null);
    }
    const proprietorRole = dto?.proprietorRole ?? BusinessProprietorRole.PRIMARY;
    await this.assertProprietorRoleAllowed(firebaseId, proprietorRole);
    const vatReportingType = this.resolveVatReportingType(
      dto?.businessType as BusinessType | null | undefined,
      dto?.vatReportingType as VATReportingType | null | undefined,
    );
    if (dto?.businessNumber) {
      const existing = await this.getBusinessByNumber(dto.businessNumber);
      if (existing && existing.firebaseId !== firebaseId) {
        throw new BadRequestException('מספר עסק זה כבר רשום במערכת תחת משתמש אחר');
      }
    }
    const business = this.businessRepo.create({
      firebaseId,
      proprietorRole,
      businessName: dto?.businessName ?? null,
      businessNumber: dto?.businessNumber ?? null,
      businessAddress: dto?.businessAddress ?? null,
      businessPhone: dto?.businessPhone ?? null,
      businessEmail: dto?.businessEmail ?? null,
      businessType: (dto?.businessType as any) ?? null,
      businessField: (dto?.businessField as any) ?? null,
      advanceTaxPercent: dto?.advanceTaxPercent ?? null,
      vatReportingType,
    });
    const saved = await this.mutateBusinesses(firebaseId, repo => repo.save(business));

    // Fire-and-forget Drive folder provisioning for the new business so the
    // request returns immediately. provisionDriveStructure iterates all the
    // user's businesses and skips any that already have a driveFolderId, so
    // calling it again only creates the new folder.
    void this.provisionDriveForNewBusiness(firebaseId);

    return saved;
  }

  private resolveVatReportingType(
    businessType: BusinessType | null | undefined,
    vatReportingType: VATReportingType | null | undefined,
  ): VATReportingType {
    if (isExemptBusinessType(businessType)) return VATReportingType.NOT_REQUIRED;
    if (businessType == null) return VATReportingType.NOT_REQUIRED;
    if (
      vatReportingType !== VATReportingType.MONTHLY_REPORT &&
      vatReportingType !== VATReportingType.DUAL_MONTH_REPORT
    ) {
      throw new BadRequestException('עסק החייב במע״מ חייב להיות מוגדר כדיווח חודשי או דו־חודשי');
    }
    return vatReportingType;
  }

  private async provisionDriveForNewBusiness(firebaseId: string): Promise<void> {
    try {
      const user = await this.usersService.findByFirebaseId(firebaseId);
      if (!user) return;
      // Include delegated accountants so the new business folder shows up in
      // their "Shared with me" automatically.
      const accountantEmails = await this.usersService.getActiveAccountantEmailsForUser(firebaseId);
      await this.usersService.provisionDriveStructure(user, accountantEmails);
    } catch (err: any) {
      this.logger.error(
        `provisionDriveForNewBusiness failed for firebaseId=${firebaseId}: ${err?.message ?? err}`,
        err?.stack,
      );
    }
  }

  private async assertBusinessTypeAllowed(firebaseId: string, businessType: BusinessType | null): Promise<void> {
    const user = await this.usersService.findByFirebaseId(firebaseId);
    if (!isBusinessTypeAllowedForUser(!!user?.isCompany, businessType)) {
      throw new BadRequestException(`סוג עסק לא תואם לסוג ההרשמה: ${businessType}`);
    }
  }

  private async assertProprietorRoleAllowed(
    firebaseId: string,
    proprietorRole: BusinessProprietorRole,
  ): Promise<void> {
    const user = await this.usersService.findByFirebaseId(firebaseId);
    if (proprietorRole === BusinessProprietorRole.SPOUSE && (user?.isCompany || !user?.spouseId)) {
      throw new BadRequestException('לא ניתן לשייך את העסק לבן/בת זוג ללא פרטי בן/בת זוג בחשבון פרטי');
    }
  }

  /** Serialize same-owner mutations and commit the derived status with the business. */
  private async mutateBusinesses<T>(
    firebaseId: string,
    mutate: (repo: Repository<Business>) => Promise<T>,
  ): Promise<T> {
    return this.businessRepo.manager.transaction(async manager => {
      const users = manager.getRepository(User);
      const owner = await users.findOne({
        where: { firebaseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!owner) throw new NotFoundException('User not found');

      const businesses = manager.getRepository(Business);
      const result = await mutate(businesses);
      const count = await businesses.count({ where: { firebaseId } });
      const businessStatus = count === 0 ? BusinessStatus.NO_BUSINESS
        : count === 1 ? BusinessStatus.SINGLE_BUSINESS : BusinessStatus.MULTI_BUSINESS;
      await users.update({ firebaseId }, { businessStatus });
      return result;
    });
  }

  async deleteBusiness(firebaseId: string, id: number): Promise<void> {
    await this.mutateBusinesses(firebaseId, async repo => {
      const business = await repo.findOne({ where: { id, firebaseId } });
      if (!business) {
        throw new NotFoundException('Business not found or not owned by user');
      }
      await repo.remove(business);
    });
  }

}
