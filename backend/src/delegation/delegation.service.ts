import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import * as admin from 'firebase-admin';
import * as crypto from 'crypto';
import { Delegation, DelegationStatus, DelegationScope } from './delegation.entity';
import { User } from 'src/users/user.entity';
import { Business } from 'src/business/business.entity';
import { MailService } from 'src/mail/mail.service';
import { UsersService } from 'src/users/users.service';
import { withDriveProvisioningLock } from '../users/drive-provisioning-lock';
import { DelegationRevocationResponse, DriveRevocationSummary, OwnerPermission, summarizeDriveRevocation } from './delegation-revocation';
import { CreateClientByAccountantDto } from './dtos/create-client-by-accountant.dto';
import {
  UserRole,
  Gender,
  FamilyStatus,
  EmploymentType,
  BusinessStatus,
  BusinessProprietorRole,
  BusinessType,
  VATReportingType,
  TaxReportingType,
  isExemptBusinessType,
} from '../enum';

@Injectable()
export class DelegationService {
  private readonly logger = new Logger(DelegationService.name);
  private readonly firebaseAuth: admin.auth.Auth;

  constructor(
    @InjectRepository(Delegation)
    private readonly delegationRepository: Repository<Delegation>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Business)
    private readonly businessRepository: Repository<Business>,
    private readonly mailService: MailService,
    private readonly usersService: UsersService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {
    this.firebaseAuth = admin.auth();
  }


  /**
   * Get list of users who have view (or other) permission on the current user's data.
   * Delegations where userId = ownerFirebaseId.
   */
  async getDelegationsForOwner(ownerFirebaseId: string): Promise<OwnerPermission[]> {
    const delegations = await this.delegationRepository.find({
      // Retain revoked records for fresh verification/retry after reload.
      where: { userId: ownerFirebaseId },
    });
    if (delegations.length === 0) return [];
    const agentIds = delegations.map((d) => d.agentId);
    const agents = await this.userRepository.find({
      where: { firebaseId: In(agentIds) },
      select: ['firebaseId', 'email', 'fName', 'lName'],
    });
    const agentByFirebaseId = new Map(agents.map((a) => [a.firebaseId, a]));
    const permissions: OwnerPermission[] = [];
    for (const d of delegations) {
      const agent = agentByFirebaseId.get(d.agentId);
      let summary: DriveRevocationSummary = { driveStatus: 'NOT_CHECKED', retainedAccess: false, message: 'הרשאה פעילה' };
      if (d.status === DelegationStatus.REVOKED) {
        try {
          // Read-only: a page visit must not revoke external access.
          summary = await withDriveProvisioningLock(this.dataSource, ownerFirebaseId, async runner => {
            const current = await runner.manager.getRepository(Delegation).findOne({ where: { id: d.id, userId: ownerFirebaseId } });
            if (!current) throw new NotFoundException('ההרשאה לא נמצאה');
            d.status = current.status;
            d.scopes = current.scopes;
            if (current.status === DelegationStatus.ACTIVE) {
              return { driveStatus: 'NOT_CHECKED', retainedAccess: false, message: 'הרשאה פעילה' } as DriveRevocationSummary;
            }
            const currentAgent = await runner.manager.getRepository(User).findOne({ where: { firebaseId: d.agentId }, select: ['email'] });
            return summarizeDriveRevocation(await this.usersService.inspectAccountantDriveAccess(ownerFirebaseId, currentAgent?.email ?? '', runner.manager));
          });
        } catch {
          summary = summarizeDriveRevocation();
        }
      }
      permissions.push({
        id: d.id,
        agentId: d.agentId,
        email: agent?.email ?? '',
        fullName: ([agent?.fName, agent?.lName].filter(Boolean).join(' ').trim() || agent?.email) ?? '',
        scopes: d.scopes ?? [],
        status: d.status,
        ...summary,
      });
    }
    return permissions;
  }

  /**
   * Revoke a single delegation by id — client-only (the delegation's own
   * `userId`), never callable by the accountant on the other end. Flips
   * status to REVOKED rather than deleting the row, matching how the rest
   * of the system already treats delegation history (FirebaseAuthGuard and
   * accountant client-list queries filter on `status = ACTIVE`, so a REVOKED row
   * loses access on the accountant's very next delegated request — there is no
   * separate cache or Firebase custom-claim to invalidate).
   * The grant is per user and covers all that user's businesses. Keep the
   * REVOKED row as the durable retry anchor; external results are read afresh.
   */
  async revokeDelegation(ownerFirebaseId: string, delegationId: number, retryOnly = false): Promise<DelegationRevocationResponse> {
    const delegation = await this.delegationRepository.findOne({
      where: { id: delegationId },
    });
    // Not found or belongs to a different owner — same 404, so the caller
    // can't probe for the existence of another user's delegation ids.
    if (!delegation || delegation.userId !== ownerFirebaseId) {
      throw new NotFoundException('ההרשאה לא נמצאה');
    }
    if (retryOnly && delegation.status !== DelegationStatus.REVOKED) {
      throw new ConflictException('ההרשאה פעילה. יש לרענן את הרשימה ולבטל אותה במפורש.');
    }
    // Commit local denial before waiting for any Drive request or provisioning lock.
    // A narrow UPDATE cannot recreate a concurrently removed delegation.
    if (delegation.status === DelegationStatus.ACTIVE) {
      const changed = await this.delegationRepository.update(
        { id: delegationId, userId: ownerFirebaseId, status: DelegationStatus.ACTIVE },
        { status: DelegationStatus.REVOKED },
      );
      if (!changed.affected) {
        const current = await this.delegationRepository.findOne({ where: { id: delegationId, userId: ownerFirebaseId } });
        if (!current || current.status !== DelegationStatus.REVOKED) throw new ConflictException('ההרשאה השתנתה. יש לרענן ולנסות שוב.');
      }
    }
    const response = (summary: DriveRevocationSummary): DelegationRevocationResponse =>
      ({ id: delegationId, status: DelegationStatus.REVOKED, ...summary });
    try {
      return await withDriveProvisioningLock(this.dataSource, ownerFirebaseId, async runner => {
        const current = await runner.manager.getRepository(Delegation).findOne({ where: { id: delegationId, userId: ownerFirebaseId } });
        if (!current || current.status !== DelegationStatus.REVOKED) throw new ConflictException('ההרשאה השתנתה. יש לרענן ולנסות שוב.');
        const agent = await runner.manager.getRepository(User).findOne({ where: { firebaseId: current.agentId }, select: ['email'] });
        const result = await this.usersService.revokeAccountantDriveAccess(ownerFirebaseId, agent?.email ?? '', [], runner.manager);
        return response(summarizeDriveRevocation(result));
      });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      // Never turn a verified local revoke into a generic "failed" response merely
      // because Google is unavailable. Recheck local state before reporting it.
      const current = await this.delegationRepository.findOne({ where: { id: delegationId, userId: ownerFirebaseId } });
      if (!current || current.status !== DelegationStatus.REVOKED) throw new ConflictException('ההרשאה השתנתה. יש לרענן ולנסות שוב.');
      return response(summarizeDriveRevocation());
    }
  }

  /**
   * Grant view-only permission to an existing user by email.
   * Owner = current user; the user with the given email gets DOCUMENTS_READ.
   * Sends email to the user that view permission was granted.
   */
  async grantViewPermissionByEmail(
    ownerFirebaseId: string,
    email: string,
  ): Promise<{ message: string }> {
    const normalizedEmail = email.trim().toLowerCase();
    const agent = await this.userRepository.findOne({
      where: { email: normalizedEmail },
    });
    if (!agent) {
      throw new NotFoundException('המשתמש לא קיים במערכת');
    }
    const owner = await this.userRepository.findOne({
      where: { firebaseId: ownerFirebaseId },
      select: ['fName', 'lName', 'email'],
    });
    const ownerName = owner
      ? [owner.fName, owner.lName].filter(Boolean).join(' ').trim() || owner.email
      : 'משתמש';
    // EXPENSES_APPROVE is always included even on a view-only grant —
    // approval authority over pending expenses is not a client-configurable
    // permission (see DelegationScope doc comment).
    const alreadyActive = await this.persistOwnerGrant(ownerFirebaseId, agent.firebaseId,
      [DelegationScope.DOCUMENTS_READ, DelegationScope.EXPENSES_APPROVE]);
    if (alreadyActive) return { message: 'למשתמש זה כבר ניתנה הרשאה' };
    await this.sendViewPermissionGrantedEmail(agent, ownerName);
    return { message: 'ההרשאה ניתנה בהצלחה' };
  }

  private async sendViewPermissionGrantedEmail(
    agent: { email: string; fName?: string; lName?: string },
    ownerName: string,
  ): Promise<void> {
    const appUrl = process.env.FRONTEND_URL ?? 'https://app.keepintax.co.il';
    const subject = 'ניתנה לך הרשאה לצפייה';
    const greeting = agent.fName ? `שלום ${agent.fName},` : 'שלום,';
    const bodyLine = `ניתנה לך הרשאה לצפייה בחשבון Keepintax של ${ownerName}.`;
    const linkLine = `לכניסה למערכת לחץ כאן: <a href="${appUrl}">${appUrl}</a>`;
    const text = `${greeting}\n\n${bodyLine}\n\nלכניסה למערכת: ${appUrl}\n\nתודה.`;
    const htmlContent = this.buildRtlEmailHtml([greeting, '', bodyLine, '', linkLine, '', 'תודה.']);
    await this.mailService.sendMail(agent.email, subject, text, htmlContent);
  }

  /** בונה HTML למייל בעברית עם כיוון RTL */
  private buildRtlEmailHtml(paragraphs: string[]): string {
    const body = paragraphs
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return '<br>';
        return `<p dir="rtl" style="direction: rtl; text-align: right; unicode-bidi: embed; margin: 10px 0;">${trimmed}</p>`;
      })
      .join('');
    return `<!DOCTYPE html>
<html dir="rtl" lang="he">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
  <style>
    * { direction: rtl; text-align: right; }
    body { font-family: Arial, Helvetica, sans-serif; direction: rtl; text-align: right; margin: 0; padding: 20px; }
    p { direction: rtl; text-align: right; margin: 10px 0; unicode-bidi: embed; }
  </style>
</head>
<body>
  <div dir="rtl" style="direction: rtl; text-align: right; unicode-bidi: embed;">${body}</div>
</body>
</html>`;
  }


  // ─── Referral signup ─────────────────────────────────────────────────────

  /** Excludes visually-ambiguous characters (0/O, 1/I/l). ~40 bits of entropy at length 8. */
  private static readonly REFERRAL_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  private static readonly REFERRAL_CODE_LENGTH = 8;

  private generateReferralCode(): string {
    const bytes = crypto.randomBytes(DelegationService.REFERRAL_CODE_LENGTH);
    let code = '';
    for (const b of bytes) {
      code += DelegationService.REFERRAL_CODE_ALPHABET[b % DelegationService.REFERRAL_CODE_ALPHABET.length];
    }
    return code;
  }

  /**
   * Returns the accountant's referral code, generating one lazily on first
   * call. Retries on the rare case the random code collides with another
   * accountant's (unique index ux_user_referral_code), and is safe against a
   * concurrent call for the SAME accountant racing to set the first code
   * (the conditional UPDATE only ever writes when referralCode is still NULL).
   */
  async getOrCreateReferralCode(agentFirebaseId: string): Promise<string> {
    const agent = await this.userRepository.findOne({ where: { firebaseId: agentFirebaseId } });
    if (!agent) {
      throw new NotFoundException('משתמש לא נמצא');
    }
    if (agent.referralCode) {
      return agent.referralCode;
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = this.generateReferralCode();
      try {
        const result = await this.userRepository
          .createQueryBuilder()
          .update(User)
          .set({ referralCode: code })
          .where('firebaseId = :firebaseId', { firebaseId: agentFirebaseId })
          .andWhere('referralCode IS NULL')
          .execute();

        if (result.affected === 1) {
          return code;
        }

        // Someone else set it concurrently (same accountant, racing request)
        // — return the winner's code rather than erroring or double-writing.
        const refreshed = await this.userRepository.findOne({ where: { firebaseId: agentFirebaseId } });
        if (refreshed?.referralCode) {
          return refreshed.referralCode;
        }
      } catch (err: any) {
        const isDup = err?.code === 'ER_DUP_ENTRY' || err?.driverError?.code === 'ER_DUP_ENTRY';
        if (!isDup) throw err;
        // Collided with a DIFFERENT accountant's code — regenerate and retry.
      }
    }
    throw new InternalServerErrorException('נכשל ביצירת קוד הפניה — נסה שוב');
  }

  /**
   * Public lookup for the referral landing banner — deliberately returns only
   * the accountant's display name, never email/phone/other PII.
   */
  async getReferralInfo(code: string): Promise<{ accountantName: string }> {
    const agent = await this.userRepository.findOne({ where: { referralCode: code } });
    if (!agent) {
      throw new NotFoundException('קישור ההפניה אינו תקין');
    }
    const accountantName =
      [agent.fName, agent.lName].filter(Boolean).join(' ').trim() || 'רואה החשבון שלך';
    return { accountantName };
  }

  /**
   * Existing-user consent path for a referral link: an already-registered
   * user (redirected here post-login) grants the referring accountant full
   * access. Delegation-only — never touches the user's Subscription/plan/
   * trial (that only happens for brand-new signups, in UsersService.signup).
   * An ACTIVE row is idempotent. A REVOKED row is reactivated only by this
   * explicit authenticated owner action, serialized with Drive revocation.
   */
  async consentToReferral(
    userFirebaseId: string,
    code: string,
  ): Promise<{ message: string; accountantName: string }> {
    const agent = await this.userRepository.findOne({ where: { referralCode: code } });
    if (!agent) {
      throw new NotFoundException('קישור ההפניה אינו תקין');
    }
    if (agent.firebaseId === userFirebaseId) {
      throw new BadRequestException('לא ניתן להעניק גישה לעצמך');
    }
    const accountantName =
      [agent.fName, agent.lName].filter(Boolean).join(' ').trim() || agent.email;

    const alreadyActive = await this.persistOwnerGrant(userFirebaseId, agent.firebaseId,
      [DelegationScope.DOCUMENTS_READ, DelegationScope.DOCUMENTS_WRITE, DelegationScope.EXPENSES_APPROVE]);
    if (alreadyActive) return { message: 'הגישה לרואה החשבון כבר קיימת', accountantName };

    return { message: 'הגישה ניתנה בהצלחה', accountantName };
  }

  private async persistOwnerGrant(userId: string, agentId: string, scopes: DelegationScope[]): Promise<boolean> {
    return withDriveProvisioningLock(this.dataSource, userId, async runner => {
      const repository = runner.manager.getRepository(Delegation);
      const existing = await repository.findOne({ where: { userId, agentId } });
      if (existing?.status === DelegationStatus.ACTIVE) return true;
      if (existing) {
        const changed = await repository.update({ id: existing.id, status: DelegationStatus.REVOKED },
          { status: DelegationStatus.ACTIVE, scopes });
        if (!changed.affected) throw new ConflictException('ההרשאה השתנתה. יש לרענן ולנסות שוב.');
      } else {
        await repository.save(repository.create({ userId, agentId, externalCustomerId: null, status: DelegationStatus.ACTIVE, scopes }));
      }
      return false;
    });
  }

  /**
   * Returns one row per (user, business) for the accountant's clients.
   * When a user has granted permission, the accountant sees all businesses under that user.
   * If a user has no businesses, one row is still returned with user data and null business fields.
   */
  async getUsersForAgent(agentFirebaseId: string): Promise<{
    firebaseId: string;
    fullName: string;
    fName: string;
    lName: string;
    id: string;
    businessType: BusinessType | null;
    email: string;
    businessId: number | null;
    businessNumber: string | null;
    businessName: string | null;
    vatReportingType: VATReportingType | null;
    taxReportingType: TaxReportingType | null;
    nationalInsRequired: boolean | null;
  }[]> {
    const delegations = await this.delegationRepository.find({
      where: { agentId: agentFirebaseId, status: DelegationStatus.ACTIVE },
    });
    const userFirebaseIds = delegations.map((d) => d.userId);
    if (userFirebaseIds.length === 0) return [];

    const users = await this.userRepository.findBy({
      firebaseId: In(userFirebaseIds),
    });
    const userByFirebaseId = new Map(users.map((u) => [u.firebaseId, u]));

    const businesses = await this.businessRepository.find({
      where: { firebaseId: In(userFirebaseIds) },
      select: ['id', 'firebaseId', 'businessType', 'businessNumber', 'businessName', 'vatReportingType', 'taxReportingType', 'nationalInsRequired'],
    });
    const businessesByFirebaseId = new Map<string, typeof businesses>();
    for (const b of businesses) {
      const list = businessesByFirebaseId.get(b.firebaseId) ?? [];
      list.push(b);
      businessesByFirebaseId.set(b.firebaseId, list);
    }

    const rows: {
      firebaseId: string;
      fullName: string;
      fName: string;
      lName: string;
      id: string;
      businessType: BusinessType | null;
      email: string;
      businessId: number | null;
      businessNumber: string | null;
      businessName: string | null;
      vatReportingType: VATReportingType | null;
      taxReportingType: TaxReportingType | null;
      nationalInsRequired: boolean | null;
    }[] = [];

    for (const user of users) {
      const fullName = `${user.fName || ''} ${user.lName || ''}`.trim() || user.email;
      const base = {
        firebaseId: user.firebaseId,
        fullName,
        fName: user.fName || '',
        lName: user.lName || '',
        id: user.id || '',
        email: user.email || '',
      };
      const userBusinesses = businessesByFirebaseId.get(user.firebaseId) ?? [];
      if (userBusinesses.length === 0) {
        rows.push({
          ...base,
          businessType: null,
          businessId: null,
          businessNumber: null,
          businessName: null,
          vatReportingType: null,
          taxReportingType: null,
          nationalInsRequired: null,
        });
      } else {
        for (const b of userBusinesses) {
          rows.push({
            ...base,
            businessType: b.businessType ?? null,
            businessId: b.id,
            businessNumber: b.businessNumber ?? null,
            businessName: b.businessName ?? null,
            vatReportingType: b.vatReportingType ?? null,
            taxReportingType: b.taxReportingType ?? null,
            nationalInsRequired: b.nationalInsRequired ?? null,
          });
        }
      }
    }
    return rows;
  }

  /**
   * Remove a client from the accountant's list without deleting the revoke/retry
   * anchor. Use the same verified lifecycle as owner revocation.
   */
  async deleteClientByAccountant(
    accountantFirebaseId: string,
    clientFirebaseId: string,
  ): Promise<DelegationRevocationResponse> {
    const delegation = await this.delegationRepository.findOne({
      where: { agentId: accountantFirebaseId, userId: clientFirebaseId },
    });
    if (!delegation) {
      throw new NotFoundException('לא נמצא קישור ללקוח זה');
    }
    return this.revokeDelegation(clientFirebaseId, delegation.id);
  }

  /**
   * Create a new client by an accountant (רואה חשבון).
   * Creates: Firebase user (email + password = "KE" + phone), User in DB, Delegation record.
   * Ensures client does not already exist (by email).
   */
  async createClientByAccountant(
    accountantFirebaseId: string,
    dto: CreateClientByAccountantDto,
  ): Promise<{ firebaseId: string; fullName: string }> {
    // 1. Ensure client does not already exist (by email)
    const existingUser = await this.userRepository.findOne({
      where: { email: dto.email.trim().toLowerCase() },
    });
    if (existingUser) {
      throw new ConflictException(`העסק כבר קיים במערכת`);
    }

    // 1b. Friendly duplicate check ahead of ux_business_number — before the
    // Firebase user is created, so a duplicate doesn't orphan a Firebase account.
    const businessNumber = dto.businessNumber?.trim();
    if (businessNumber) {
      const existingBusiness = await this.businessRepository.findOne({
        where: { businessNumber },
      });
      if (existingBusiness) {
        throw new ConflictException(`עסק עם מספר ${businessNumber} כבר קיים במערכת`);
      }
    }

    const password = `KE${dto.phone.replace(/\D/g, '')}`;
    const displayName =
      dto.fName && dto.lName
        ? `${dto.fName.trim()} ${dto.lName.trim()}`
        : dto.email;

    let firebaseUser: admin.auth.UserRecord;

    // 2. Create Firebase user with email and password = "KE" + phone
    try {
      firebaseUser = await this.firebaseAuth.createUser({
        email: dto.email.trim(),
        password,
        displayName,
        emailVerified: false,
      });
    } catch (error: any) {
      if (error?.code === 'auth/email-already-exists') {
        throw new ConflictException(`העסק כבר קיים במערכת`);
      }
      throw new InternalServerErrorException(
        `יצירת משתמש בפיירבייס נכשלה: ${error?.message || error}`,
      );
    }

    const firebaseId = firebaseUser.uid;

    const dateOfBirth = dto.dateOfBirth
      ? new Date(dto.dateOfBirth)
      : new Date();
    const addressOrCity = dto.address?.trim() ?? '';

    // 3-4. Create User + Subscription + Business + Delegation atomically —
    // a failure anywhere in here rolls back everything, so a failed client
    // creation never leaves a dangling User row with no Subscription.
    const resolvedBusinessType = dto.businessType ?? BusinessType.EXEMPT;
    const vatDefault = isExemptBusinessType(resolvedBusinessType)
      ? VATReportingType.NOT_REQUIRED
      : VATReportingType.DUAL_MONTH_REPORT;

    let newUser: User;
    try {
      newUser = await this.dataSource.transaction(async (manager) => {
        const userRepo = manager.getRepository(User);
        const businessRepo = manager.getRepository(Business);
        const delegationRepo = manager.getRepository(Delegation);

        // 3. Create User in DB (כתובת נשמרת בשדה city)
        const user = userRepo.create({
          firebaseId,
          email: dto.email.trim(),
          phone: dto.phone?.trim() ?? '',
          fName: dto.fName?.trim() ?? '',
          lName: dto.lName?.trim() ?? '',
          id: dto.id?.trim() ?? '',
          gender: Gender.MALE,
          dateOfBirth,
          city: addressOrCity,
          address: null,
          employmentStatus: EmploymentType.SELF_EMPLOYED,
          familyStatus: FamilyStatus.SINGLE,
          role: [UserRole.REGULAR],
          businessStatus: BusinessStatus.SINGLE_BUSINESS,
          createdAt: new Date(),
        });
        const savedUser = await userRepo.save(user);

        // Subscription row — same trial-creation path as signup(), so delegated
        // clients get identical TRIAL/all-modules access instead of a
        // hand-rolled (and previously inconsistent) legacy state.
        await this.usersService.ensureTrialSubscription(firebaseId, manager);

        // 3b. יוצרים תמיד עסק בטבלת העסקים לפי השדות הרלוונטיים
        const business = businessRepo.create({
          firebaseId,
          businessName: dto.businessName?.trim() ?? null,
          businessNumber: dto.businessNumber?.trim() ?? null,
          proprietorRole: BusinessProprietorRole.PRIMARY,
          businessType: resolvedBusinessType,
          businessAddress: addressOrCity || null,
          businessPhone: dto.phone?.trim() ?? null,
          businessEmail: dto.email.trim() || null,
          vatReportingType: vatDefault,
          taxReportingType: TaxReportingType.DUAL_MONTH_REPORT,
          nationalInsRequired: false,
        });
        await businessRepo.save(business);

        // 4. Create Delegation (accountant -> client)
        const delegation = delegationRepo.create({
          userId: firebaseId,
          agentId: accountantFirebaseId,
          externalCustomerId: null,
          status: DelegationStatus.ACTIVE,
          scopes: [DelegationScope.DOCUMENTS_READ, DelegationScope.DOCUMENTS_WRITE, DelegationScope.EXPENSES_APPROVE],
        });
        await delegationRepo.save(delegation);

        return savedUser;
      });
    } catch (err) {
      // The DB transaction rolled back, but the Firebase Auth user (created
      // above, before this block, since Firebase isn't transactional) still
      // exists. Without this cleanup it would be a fully orphaned account
      // with ZERO trace anywhere in our own DB.
      await this.firebaseAuth.deleteUser(firebaseId).catch((cleanupErr) =>
        this.logger.error(
          `[createClientByAccountant] Firebase cleanup failed for orphaned uid=${firebaseId}: ${cleanupErr?.message ?? cleanupErr}`,
          cleanupErr?.stack,
        ),
      );
      throw err;
    }

    // 5. Fire-and-forget Drive provisioning for the new client, plus share with
    //    the accountant's email so the folders show up in their "Shared with me".
    //    Looks up the accountant's email and passes it to provisionDriveStructure.
    void this.provisionClientDriveForAccountant(newUser, accountantFirebaseId).catch(err =>
      this.logger.error(
        `[createClientByAccountant] background Drive provisioning failed for client ${firebaseId}: ${err?.message ?? err}`,
        err?.stack,
      ),
    );

    const fullName = `${newUser.fName} ${newUser.lName}`.trim() || dto.email;
    return { firebaseId, fullName };
  }

  private async provisionClientDriveForAccountant(
    clientUser: User,
    accountantFirebaseId: string,
  ): Promise<void> {
    const accountant = await this.userRepository.findOne({
      where: { firebaseId: accountantFirebaseId },
      select: ['email'],
    });
    const extraEmails = accountant?.email ? [accountant.email] : [];
    await this.usersService.provisionDriveStructure(clientUser, extraEmails);
  }
}
