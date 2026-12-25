import { beginBankingAttempt, isBankingAttempt, trackBankingAttempt } from './onboarding-banking-progress';
import { FeezbackUserActivityInterceptor } from './core/feezback-user-activity.interceptor';
import { UseInterceptors } from '@nestjs/common';
import { FeezbackDisconnectionService, DisconnectRequest } from './feezback-disconnection.service';
import { BankingBatchError, bankingIssue } from './core/open-banking-issue';
import { ServiceUnavailableException } from '@nestjs/common';
import { BadRequestException, Body, Controller, ForbiddenException, Get, Logger, Param, Post, Query, Req, UseGuards, Res } from '@nestjs/common';
import type { SourceResult } from '../transactions/user-source-sync-state.entity';
import { FeezbackService } from './feezback.service';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { SubscriptionGuard } from '../guards/subscription.guard';
import { RequireModule } from '../decorators/require-module.decorator';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { UsersService } from '../users/users.service';
import { ModuleName } from '../enum';
import type { Request, Response } from 'express';
import { log } from 'node:console';
import * as fs from 'fs';
import * as path from 'path';
import { FeezbackWebhookRouterService } from './router/feezback-webhook-router.service';
import { assertFeezbackWebhookAuthentication } from './webhook/feezback-webhook-auth';
import { UserSyncStateService } from '../transactions/user-sync-state.service';
import { OpenBankingEnrollmentService } from '../billing/services/open-banking-enrollment.service';
import { Optional } from '@nestjs/common';
import { OpenBankingTermsService } from './open-banking-terms.service';

@Controller('feezback')
@UseInterceptors(FeezbackUserActivityInterceptor)
@RequireModule(ModuleName.OPEN_BANKING)
export class FeezbackController {
  private readonly logger = new Logger(FeezbackController.name);

  constructor(
    private readonly feezbackService: FeezbackService,
    private readonly usersService: UsersService,
    private readonly routerService: FeezbackWebhookRouterService,
    private readonly userSyncStateService: UserSyncStateService,
    @Optional() private readonly enrollment: OpenBankingEnrollmentService | undefined,
    @Optional() private readonly disconnection: FeezbackDisconnectionService | undefined,
    private readonly terms: OpenBankingTermsService,
  ) { }

  @Post('webhook-router')
  handleWebhookRouter(@Req() req: Request, @Res() res: Response): void {
    assertFeezbackWebhookAuthentication(req.headers['x-feezback-secret'], this.logger);
    // Return 200 immediately (do not block)
    res.status(200).json({ received: true });

    // Fire-and-forget forwarding
    void this.routerService.forward(req).catch((err) => {
      // Should never throw, but just in case
      // this.logger.error('Unexpected error in forward()', err?.stack || String(err));
    });
  }

  private async disconnectionSubject(req: AuthenticatedRequest, target?: string): Promise<string> {
    const subject = target ?? req.user?.firebaseId;
    const actor = req.user?.actorFirebaseId ?? req.user?.firebaseId;
    if (typeof subject !== 'string' || !subject.trim() || !actor) throw new ForbiddenException('Authentication required');
    if (actor !== subject || req.isDelegatedAccess || req.isAdminImpersonation) {
      if (!await this.usersService.isAdmin(actor)) throw new ForbiddenException('Only the owner or an administrator may disconnect open banking');
    }
    return subject;
  }

  @Get('disconnection-targets')
  @UseGuards(FirebaseAuthGuard)
  async disconnectionTargets(@Req() req: AuthenticatedRequest, @Query('firebaseId') firebaseId?: string) {
    const subject = await this.disconnectionSubject(req, firebaseId);
    try { return await this.disconnection!.storedTargets(subject); }
    catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException({supportError:bankingIssue(this.logger,'connection_save',subject,'stored_permissions_read_failed',error)});
    }
  }

  @Post('refresh-permissions')
  @UseGuards(FirebaseAuthGuard)
  async refreshPermissions(@Req() req: AuthenticatedRequest, @Body() body: { firebaseId?: string; onboardingAttempt?: string } = {}) {
    const firebaseId = await this.disconnectionSubject(req, body.firebaseId);
    if (body.onboardingAttempt !== undefined &&
      (!isBankingAttempt(body.onboardingAttempt) || req.user?.firebaseId !== firebaseId || req.isDelegatedAccess || req.isAdminImpersonation))
      throw new BadRequestException('Invalid onboarding attempt');
    const attempt = trackBankingAttempt(firebaseId, body.onboardingAttempt, 'manual');
    try {
      const result = await this.feezbackService.refreshUserSources(firebaseId, 'permissions-refresh');
      attempt?.finish(result);
      return result;
    } catch (error) {
      attempt?.fail();
      if (error instanceof BadRequestException) throw error;
      const issue = error instanceof BankingBatchError ? error.issues[0]
        : bankingIssue(this.logger, 'consent_check', firebaseId, 'permissions_refresh_failed', error);
      try {
        const stored = await this.disconnection!.storedTargets(firebaseId);
        return { ...stored, complete: false, supportError: issue };
      } catch { throw new ServiceUnavailableException({supportError:issue}); }
    }
  }

  @Post('disconnect')
  @UseGuards(FirebaseAuthGuard)
  async disconnect(@Req() req: AuthenticatedRequest, @Body() body: DisconnectRequest & { firebaseId?: string }) {
    const firebaseId = await this.disconnectionSubject(req, body?.firebaseId);
    try { return await this.disconnection!.disconnect(firebaseId, body); }
    catch(error) {
      if (error instanceof BadRequestException) throw error;
      const issue = error instanceof BankingBatchError ? error.issues[0]
        : bankingIssue(this.logger,'connection_save',firebaseId,'disconnection_failed',error);
      throw new ServiceUnavailableException({supportError:issue});
    }
  }

  @Get('connection-options')
  @UseGuards(FirebaseAuthGuard, SubscriptionGuard)
  async connectionOptions(@Req() req: AuthenticatedRequest) {
    const firebaseId = req.user!.firebaseId;
    try {
      // Reconcile stale connection flags before deciding whether to offer the
      // spouse choice. This only reads provider state; it never revokes consent.
      const state = await this.disconnection!.targets(firebaseId);
      if (state.complete && state.consents.length === 0) return { offerSpouse: false };
    } catch (error) {
      const response = error instanceof BadRequestException ? error.getResponse() : null;
      // Synthetic demos intentionally have local connection flags and no live
      // provider registration. Preserve that existing behavior, not other errors.
      if (!response || typeof response !== 'object' ||
        (response as { code?: string }).code !== 'SYNTHETIC_OPEN_BANKING') throw error;
    }
    return this.feezbackService.getConnectionOptions(firebaseId);
  }

  @Post('consent-link')
  @UseGuards(FirebaseAuthGuard, SubscriptionGuard)
  async createConsentLink(@Req() req: AuthenticatedRequest, @Body() body: { spouse?: boolean; onboardingAttempt?: string; termsAcceptance?: unknown } = {}) {
    if (body.spouse !== undefined && typeof body.spouse !== 'boolean') throw new BadRequestException('spouse must be boolean');
    const firebaseId = req.user?.firebaseId;

    if (!firebaseId) {
      throw new Error('User ID not found — Firebase authentication required');
    }

    await this.enrollment!.assertCanConnect({ subjectFirebaseId: firebaseId,
      actorFirebaseId: req.user?.actorFirebaseId ?? null, isDelegatedAccess: req.isDelegatedAccess,
      isAdminImpersonation: req.isAdminImpersonation });
    if ((req.user?.actorFirebaseId ?? firebaseId) !== firebaseId || req.isDelegatedAccess || req.isAdminImpersonation) {
      throw new ForbiddenException('Only the account owner may accept banking terms');
    }
    if (body.onboardingAttempt !== undefined) {
      if (!isBankingAttempt(body.onboardingAttempt) || req.user?.actorFirebaseId !== firebaseId ||
          req.isDelegatedAccess || req.isAdminImpersonation)
        throw new BadRequestException('Invalid onboarding attempt');
      await this.feezbackService.assertOnboardingIntroductions(firebaseId);
    }

    // Acceptance is recorded even if the later provider link fails; it is not
    // evidence that a bank was connected. No link is issued on persistence failure.
    await this.terms.record(firebaseId, body.termsAcceptance, body.spouse === true);

    // Create the onboarding link without prerequisite provider reads. Connection
    // proof remains in post-consent/webhook discovery and pending recovery.

    // Stamp the moment the user kicks off the Feezback consent flow. The
    // post-consent endpoint compares this against `fullFinishedAt` to know
    // whether the webhook-triggered sync has already covered this flow —
    // independent of how long the user spends on the Feezback portal.
    //
    // Dedup: if the user double-clicked (the previous stamp is < 5 s old),
    // skip the re-stamp. Without this, the second click would overwrite the
    // first timestamp; if the first flow's sync completes between the two
    // stamps, the post-consent endpoint would falsely report 'pending'.
    //
    // Errors here are NOT swallowed — if stamping fails, the consent flow
    // must not proceed (post-consent and login gates rely on the timestamp).
    // The frontend already shows an error toast on consent-link failure.
    const masked = firebaseId.length >= 8 ? firebaseId.substring(0, 8) + '...' : firebaseId;
    const CLICK_DEDUP_MS = 5_000;
    const state = await this.feezbackService.getUserSyncState(firebaseId);
    const last = state?.lastConsentInitiatedAt;
    const isFreshClick = !last || Date.now() - new Date(last).getTime() > CLICK_DEDUP_MS;
    if (isFreshClick) {
      await this.feezbackService.markConsentInitiated(firebaseId);
      this.logger.log(`[ConsentLink] markConsentInitiated stamped firebaseId=${masked}`);
    } else {
      this.logger.log(`[ConsentLink] markConsentInitiated skipped (dedup ${CLICK_DEDUP_MS}ms) firebaseId=${masked}`);
    }

    if (body.onboardingAttempt !== undefined) {
      const stored = await this.disconnection!.storedTargets(firebaseId);
      beginBankingAttempt(firebaseId, body.onboardingAttempt, body.spouse ? 'spouse' : 'primary', stored.consents);
      return this.feezbackService.createConsentLink(firebaseId, body.spouse === true, body.onboardingAttempt);
    }
    return body.spouse === true ? this.feezbackService.createConsentLink(firebaseId, true)
      : this.feezbackService.createConsentLink(firebaseId);
  }


  /**
   * Admin debug tool: mint a Feezback consent JWT for an arbitrary
   * firebaseId without going through the real consent-link flow. Admin-only
   * (same pattern as the other admin/* diagnostics below) — this was
   * previously unguarded with a hardcoded target, which let anyone mint a
   * token for a fixed test user.
   */
  @Post('debug-token')
  @UseGuards(FirebaseAuthGuard)
  async debugToken(
    @Req() req: AuthenticatedRequest,
    @Query('firebaseId') firebaseId: string,
  ) {
    const adminFirebaseId = req.user?.actorFirebaseId ?? req.user?.firebaseId;
    if (!adminFirebaseId) throw new ForbiddenException('Admin authentication required');

    const isAdmin = await this.usersService.isAdmin(adminFirebaseId);
    if (!isAdmin) throw new ForbiddenException('Admin access required');

    if (!firebaseId) throw new BadRequestException('firebaseId query parameter is required');

    const token = await (this.feezbackService as any).feezbackJwtService.generateConsentJwt(
      firebaseId,
    );

    return { token };
  }


  // @Post('get-access-token')
  // // @UseGuards(FirebaseAuthGuard)
  // async getAccessToken(@Req() req: AuthenticatedRequest) {

  //   // const firebaseId = req.user?.firebaseId;
  //   const firebaseId = "AxFm5xBcYlMTV5kb5OAnde5Rbh62"

  //   if (!firebaseId) {
  //     throw new Error('User ID not found — Firebase authentication required');
  //   }

  //   const token = await (this.feezbackService as any).feezbackJwtService.generateAccessToken(firebaseId);

  //   return { token };
  // }

  @Get('source-identities')
  @UseGuards(FirebaseAuthGuard, SubscriptionGuard)
  async sourceIdentities(@Req() req: AuthenticatedRequest) {
    if (!req.user?.firebaseId) throw new ForbiddenException();
    return this.feezbackService.getSourceIdentities(req.user.firebaseId);
  }

  @Get('user-accounts')
  @UseGuards(FirebaseAuthGuard, SubscriptionGuard)
  async getUserAccounts(@Req() req: AuthenticatedRequest) {
    const firebaseId = req.user?.firebaseId;

    if (!firebaseId) {
      throw new Error('User ID not found — Firebase authentication required');
    }

    // Build sub identifier (same format as in consent JWT and webhook)
    // Format: {firebaseId}_sub (without @TPP_ID)
    // The @TPP_ID is added in the URL, not in the JWT sub field
    const sub = `${firebaseId}_sub`;

    // this.logger.log(`Fetching accounts for firebaseId: ${firebaseId}, sub: ${sub}`);

    try {
      const accounts = await this.feezbackService.getUserAccounts(sub);
      console.log("accounts: ", accounts);
      return accounts;
    } catch (error: any) {
      // this.logger.error(`Failed to fetch user accounts: ${error.message}`, error.stack);
      throw new Error(`Failed to fetch user accounts: ${error.message}`);
    }
  }

  // @Get('consents/sync')
  // @UseGuards(FirebaseAuthGuard)
  // async syncConsents(@Req() req: AuthenticatedRequest) {
  //   const firebaseId = req.user?.firebaseId;

  //   if (!firebaseId) {
  //     throw new Error('User ID not found — Firebase authentication required');
  //   }

  //   const sub = `${firebaseId}_sub`;

  //   // this.logger.log(`Syncing Feezback consents for firebaseId: ${firebaseId}, sub: ${sub}`);

  //   try {
  //     const consents = await this.feezbackService.syncUserConsents(firebaseId, sub);
  //     return { consents };
  //   } catch (error: any) {
  //     // this.logger.error(`Failed to sync user consents: ${error.message}`, error.stack);
  //     throw new Error(`Failed to sync user consents: ${error.message}`);
  //   }
  // }


  /**
   * Get transactions for a specific account
   * Requires authentication
   */
  @Get('transactions')
  @UseGuards(FirebaseAuthGuard, SubscriptionGuard)
  async getTransactions(
    @Req() req: AuthenticatedRequest,
    @Query('transactionsLink') transactionsLink: string,
    @Query('bookingStatus') bookingStatus?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    const firebaseId = req.user?.firebaseId;

    if (!firebaseId) {
      throw new Error('User ID not found — Firebase authentication required');
    }

    if (!transactionsLink) {
      throw new Error('Transactions link is required');
    }

    // Build sub identifier (same format as in consent JWT and webhook)
    const sub = `${firebaseId}_sub`;

    const bounds = await this.feezbackService.ownerHistoryWindow(firebaseId);
    const defaultDateFrom = dateFrom || bounds.from;
    const defaultDateTo = dateTo || bounds.to;

    // this.logger.log(`Fetching transactions for firebaseId: ${firebaseId}, sub: ${sub}`);
    // this.logger.log(`Transactions link: ${transactionsLink}`);
    // this.logger.log(`Date range: ${defaultDateFrom} to ${defaultDateTo}`);

    try {
      const transactions = await this.feezbackService.getAccountTransactions(
        sub,
        transactionsLink,
        bookingStatus || 'booked',
        defaultDateFrom,
        defaultDateTo,
      );
      return transactions;
    } catch (error: any) {
      if (error instanceof BadRequestException) throw error;
      // this.logger.error(`Failed to fetch transactions: ${error.message}`, error.stack);
      throw new Error(`Failed to fetch transactions: ${error.message}`);
    }
  }

  /**
   * Pull and persist a specific date range for an admin-selected user.
   * Returns a redacted diagnostic request/response envelope after Feezback responds.
   */
  @Post('admin-user-transactions')
  @UseGuards(FirebaseAuthGuard)
  async getAdminUserTransactions(
    @Req() req: AuthenticatedRequest,
    @Body() body: {
      firebaseId: string;
      dateFrom: string;
      dateTo: string;
      bookingStatus?: string;
      persistTransactions?: boolean;
      selectedSources: Array<{ type: 'bank' | 'card'; resourceId: string }>;
    },
  ) {
    const {
      firebaseId: targetFirebaseId,
      dateFrom,
      dateTo,
      bookingStatus = 'booked',
      persistTransactions = true,
      selectedSources,
    } = body ?? {} as any;
    const adminFirebaseId = req.user?.actorFirebaseId ?? req.user?.firebaseId;
    if (!adminFirebaseId) throw new ForbiddenException('Admin authentication required');

    const isAdmin = await this.usersService.isAdmin(adminFirebaseId);
    if (!isAdmin) throw new ForbiddenException('Admin access required');

    if (!targetFirebaseId) throw new BadRequestException('firebaseId parameter is required');

    if (!dateFrom || !dateTo) {
      throw new BadRequestException('dateFrom and dateTo parameters are required');
    }
    const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!isoDatePattern.test(dateFrom) || !isoDatePattern.test(dateTo)) {
      throw new BadRequestException('dateFrom and dateTo must use YYYY-MM-DD format');
    }
    if (dateFrom > dateTo) {
      throw new BadRequestException('dateFrom must be before or equal to dateTo');
    }
    if (!Array.isArray(selectedSources) || selectedSources.length === 0) {
      throw new BadRequestException('At least one bank account or card must be selected');
    }
    const invalidSource = selectedSources.some(source =>
      !source?.resourceId || (source.type !== 'bank' && source.type !== 'card'),
    );
    if (invalidSource) {
      throw new BadRequestException('Each selected source must include a valid type and resourceId');
    }

    return this.feezbackService.adminPullTransactionsForDateRange(
      targetFirebaseId,
      dateFrom,
      dateTo,
      bookingStatus || 'booked',
      selectedSources,
      persistTransactions,
    );
  }

  /**
   * Admin: live read of a client's accounts + cards from Feezback.
   * Diagnostic only — does NOT touch the DB.
   */
  @Get('admin/accounts/:firebaseId')
  @UseGuards(FirebaseAuthGuard)
  async adminGetAccountsAndCards(
    @Req() req: AuthenticatedRequest,
    @Param('firebaseId') targetFirebaseId: string,
  ): Promise<{ accounts: any; cards: any }> {
    const adminFirebaseId = req.user?.actorFirebaseId ?? req.user?.firebaseId;
    const isAdmin = await this.usersService.isAdmin(adminFirebaseId);
    if (!isAdmin) throw new ForbiddenException('Admin access required');
    if (!targetFirebaseId) throw new ForbiddenException('firebaseId path parameter is required');

    const result = await this.feezbackService.adminGetAccountsAndCards(targetFirebaseId);
    return result;
  }

  /**
   * Admin: trigger refreshUserSources for a specific client.
   */
  @Post('admin/refresh-sources/:firebaseId')
  @UseGuards(FirebaseAuthGuard)
  async adminRefreshUserSources(
    @Req() req: AuthenticatedRequest,
    @Param('firebaseId') targetFirebaseId: string,
  ): Promise<{ status: string }> {
    const adminFirebaseId = req.user?.actorFirebaseId ?? req.user?.firebaseId;
    const isAdmin = await this.usersService.isAdmin(adminFirebaseId);
    if (!isAdmin) throw new ForbiddenException('Admin access required');
    if (!targetFirebaseId) throw new ForbiddenException('firebaseId path parameter is required');

    await this.feezbackService.refreshUserSources(targetFirebaseId, 'admin');
    return { status: 'ok' };
  }

  /**
   * Admin: pull transactions for ONE specific source (bank account / card) of
   * a client. Reuses retrySource (bank → pullOneSource, card → card fetch) and
   * its success-side gate promotion.
   *
   * No discovery/refresh fallback: in practice the consentId/resourceId are
   * already in user_source_sync_state. If they aren't, retrySource returns a
   * clear "no valid ID" failure and we surface it as-is — the admin can run
   * "רענון מקורות" explicitly rather than this endpoint doing it implicitly.
   */
  @Post('admin/pull-source/:firebaseId')
  @UseGuards(FirebaseAuthGuard)
  async adminPullSource(
    @Req() req: AuthenticatedRequest,
    @Param('firebaseId') targetFirebaseId: string,
    @Body() body: { type: 'bank' | 'card'; sourceId: string; sourceRecordId?: number },
  ): Promise<SourceResult> {
    const adminFirebaseId = req.user?.actorFirebaseId ?? req.user?.firebaseId;
    const isAdmin = await this.usersService.isAdmin(adminFirebaseId);
    if (!isAdmin) throw new ForbiddenException('Admin access required');
    if (!targetFirebaseId) throw new ForbiddenException('firebaseId path parameter is required');
    if (!body?.type || !body?.sourceId) throw new BadRequestException('type and sourceId are required');

    const targetMask = `${targetFirebaseId.substring(0, 8)}...`;
    const result = await this.feezbackService.adminRetrySource(targetFirebaseId, body.type, body.sourceId, body.sourceRecordId);
    this.logger.log(
      `[Admin][PullSource] Done | target=${targetMask} | type=${body.type} | sourceId=${body.sourceId} | status=${result.status} | count=${result.transactionCount}`,
    );
    return result;
  }

  /**
   * Analyze transaction structure and return field mapping
   * This endpoint helps understand what fields are available in transactions
   */
  @Get('analyze-transactions-structure')
  @UseGuards(FirebaseAuthGuard, SubscriptionGuard)
  async analyzeTransactionsStructure(@Req() req: AuthenticatedRequest) {
    const firebaseId = req.user?.firebaseId;

    if (!firebaseId) {
      throw new Error('User ID not found — Firebase authentication required');
    }

    const sub = `${firebaseId}_sub`;

    try {
      // Get accounts first
      const accountsResponse = await this.feezbackService.getUserAccounts(sub);
      const accounts = accountsResponse?.accounts || [];

      if (accounts.length === 0) {
        return {
          message: 'No accounts found',
          structure: null,
        };
      }

      // Get transactions from first account only (for structure analysis)
      const firstAccount = accounts[0];
      if (!firstAccount.transactionsLink) {
        return {
          message: 'First account has no transactions link',
          structure: null,
        };
      }

      const { from: dateFrom, to: dateTo } = await this.feezbackService.ownerHistoryWindow(firebaseId);

      const transactionsResponse = await this.feezbackService.getAccountTransactions(
        sub,
        firstAccount._links.transactions.href,
        // firstAccount.transactionsLink,
        'booked',
        dateFrom,
        dateTo,
      );

      // Log raw response structure
      // this.logger.log(`Raw response type: ${typeof transactionsResponse}`);
      // this.logger.log(`Raw response keys: ${Object.keys(transactionsResponse || {}).join(', ')}`);

      // Extract transactions using same logic as main endpoint
      let transactions: any[] = [];

      if (Array.isArray(transactionsResponse)) {
        transactions = transactionsResponse;
      } else if (transactionsResponse?.transactions) {
        if (Array.isArray(transactionsResponse.transactions)) {
          transactions = transactionsResponse.transactions;
        } else if (transactionsResponse.transactions?.booked && Array.isArray(transactionsResponse.transactions.booked)) {
          transactions = transactionsResponse.transactions.booked;
        } else if (transactionsResponse.transactions?.pending && Array.isArray(transactionsResponse.transactions.pending)) {
          transactions = transactionsResponse.transactions.pending;
        }
      } else if (transactionsResponse?.data?.transactions && Array.isArray(transactionsResponse.data.transactions)) {
        transactions = transactionsResponse.data.transactions;
      } else if (transactionsResponse?.data && Array.isArray(transactionsResponse.data)) {
        transactions = transactionsResponse.data;
      } else if (transactionsResponse?.booked && Array.isArray(transactionsResponse.booked)) {
        transactions = transactionsResponse.booked;
      } else {
        const responseKeys = Object.keys(transactionsResponse || {});
        for (const key of responseKeys) {
          if (Array.isArray(transactionsResponse[key])) {
            transactions = transactionsResponse[key];
            break;
          }
        }
      }

      if (transactions.length === 0) {
        return {
          message: 'No transactions found',
          rawResponse: transactionsResponse,
          structure: null,
        };
      }

      // Analyze structure
      const sampleTransaction = transactions[0];
      const allFields = new Set<string>();
      const fieldTypes: { [key: string]: string } = {};
      const fieldExamples: { [key: string]: any } = {};

      transactions.forEach(tx => {
        Object.keys(tx).forEach(key => {
          allFields.add(key);
          const value = tx[key];
          const valueType = typeof value;

          if (!fieldTypes[key]) {
            fieldTypes[key] = valueType;
          }

          if (!fieldExamples[key] && value !== null && value !== undefined) {
            // Store a sample value (truncate if too long)
            if (typeof value === 'string' && value.length > 100) {
              fieldExamples[key] = value.substring(0, 100) + '...';
            } else if (typeof value === 'object' && !Array.isArray(value)) {
              fieldExamples[key] = JSON.stringify(value).substring(0, 200);
            } else {
              fieldExamples[key] = value;
            }
          }
        });
      });

      // Categorize fields
      const importantFields = [
        'transactionId', 'bookingDate', 'valueDate', 'transactionAmount',
        'remittanceInformationUnstructured', 'creditorName', 'debtorName',
        'category', 'standardName', 'amount', 'currency'
      ];

      const categorizedFields = {
        identifiers: Array.from(allFields).filter(f => f.includes('Id') || f.includes('Reference')),
        dates: Array.from(allFields).filter(f => f.includes('Date') || f.includes('Time')),
        amounts: Array.from(allFields).filter(f => f.includes('Amount') || f.includes('amount') || f === 'currency'),
        descriptions: Array.from(allFields).filter(f => f.includes('Information') || f.includes('Name') || f.includes('Description')),
        categories: Array.from(allFields).filter(f => f.includes('category') || f.includes('Category') || f.includes('Code')),
        other: Array.from(allFields).filter(f => !importantFields.some(imp => f.toLowerCase().includes(imp.toLowerCase()))),
      };

      return {
        metadata: {
          accountName: firstAccount.name,
          totalTransactions: transactions.length,
          dateRange: { from: dateFrom, to: dateTo },
          responseStructure: {
            isArray: Array.isArray(transactionsResponse),
            topLevelKeys: Object.keys(transactionsResponse || {}),
          },
        },
        structure: {
          allFields: Array.from(allFields).sort(),
          categorizedFields,
          fieldTypes,
          fieldExamples: Object.fromEntries(
            Array.from(allFields).map(field => [
              field,
              {
                type: fieldTypes[field],
                example: fieldExamples[field],
                isImportant: importantFields.some(imp => field.toLowerCase().includes(imp.toLowerCase())),
              }
            ])
          ),
        },
        sampleTransaction: sampleTransaction,
        sampleTransactions: transactions.slice(0, 3), // First 3 for inspection
        rawResponseSample: transactionsResponse, // Full raw response for reference
      };
    } catch (error: any) {
      // this.logger.error(`Failed to analyze transactions structure: ${error.message}`, error.stack);
      throw new Error(`Failed to analyze transactions structure: ${error.message}`);
    }
  }

  /**
   * Debug endpoint to get transaction structure
   * Returns a sample transaction and field analysis
   */
  @Get('transactions-structure')
  @UseGuards(FirebaseAuthGuard, SubscriptionGuard)
  async getTransactionsStructure(@Req() req: AuthenticatedRequest) {
    const firebaseId = req.user?.firebaseId;

    if (!firebaseId) {
      throw new Error('User ID not found — Firebase authentication required');
    }

    const sub = `${firebaseId}_sub`;

    try {
      // Get accounts first
      const accountsResponse = await this.feezbackService.getUserAccounts(sub);
      const accounts = accountsResponse?.accounts || [];

      if (accounts.length === 0) {
        return {
          message: 'No accounts found',
          structure: null,
        };
      }

      // Get transactions from first account only (for structure analysis)
      const firstAccount = accounts[0];
      if (!firstAccount.transactionsLink) {
        return {
          message: 'First account has no transactions link',
          structure: null,
        };
      }

      const { from: dateFrom, to: dateTo } = await this.feezbackService.ownerHistoryWindow(firebaseId);

      const transactionsResponse = await this.feezbackService.getAccountTransactions(
        sub,
        firstAccount._links.transactions.href,
        // firstAccount.transactionsLink,
        'booked',
        dateFrom,
        dateTo,
      );

      let transactions: any[] = [];
      if (Array.isArray(transactionsResponse)) {
        transactions = transactionsResponse;
      } else if (transactionsResponse?.transactions) {
        if (Array.isArray(transactionsResponse.transactions)) {
          transactions = transactionsResponse.transactions;
        } else if (transactionsResponse.transactions?.booked && Array.isArray(transactionsResponse.transactions.booked)) {
          transactions = transactionsResponse.transactions.booked;
        } else if (transactionsResponse.transactions?.pending && Array.isArray(transactionsResponse.transactions.pending)) {
          transactions = transactionsResponse.transactions.pending;
        }
      } else if (transactionsResponse?.data?.transactions) {
        transactions = Array.isArray(transactionsResponse.data.transactions) ? transactionsResponse.data.transactions : [];
      }

      if (transactions.length === 0) {
        return {
          message: 'No transactions found',
          structure: null,
        };
      }

      // Analyze structure
      const sampleTransaction = transactions[0];
      const allFields = new Set<string>();

      transactions.forEach(tx => {
        Object.keys(tx).forEach(key => allFields.add(key));
      });

      return {
        metadata: {
          accountName: firstAccount.name,
          totalTransactions: transactions.length,
          dateRange: { from: dateFrom, to: dateTo },
        },
        structure: {
          allFields: Array.from(allFields).sort(),
          sampleTransaction,
          fieldDescriptions: this.analyzeTransactionFields(sampleTransaction),
        },
        sampleTransactions: transactions.slice(0, 5), // First 5 for inspection
      };
    } catch (error: any) {
      // this.logger.error(`Failed to get transactions structure: ${error.message}`, error.stack);
      throw new Error(`Failed to get transactions structure: ${error.message}`);
    }
  }

  /**
   * Analyze transaction fields and provide descriptions
   */
  private analyzeTransactionFields(transaction: any): { [key: string]: any } {
    const analysis: { [key: string]: any } = {};

    Object.keys(transaction).forEach(key => {
      const value = transaction[key];
      analysis[key] = {
        type: typeof value,
        value: value,
        isArray: Array.isArray(value),
        isObject: typeof value === 'object' && value !== null && !Array.isArray(value),
        sampleValue: value,
      };
    });

    return analysis;
  }

  /**
   * List all saved transaction files
   */
  @Get('saved-transactions-files')
  @UseGuards(FirebaseAuthGuard, SubscriptionGuard)
  async listSavedTransactionFiles(@Req() req: AuthenticatedRequest) {
    try {
      const baseDir = process.cwd();
      const outputDir = path.join(baseDir, 'src', 'feezback', 'transactions-data');

      if (!fs.existsSync(outputDir)) {
        return {
          message: 'No transactions data directory found',
          directory: outputDir,
          files: [],
        };
      }

      const files = fs.readdirSync(outputDir)
        .filter(file => file.endsWith('.json'))
        .map(file => {
          const filePath = path.join(outputDir, file);
          const stats = fs.statSync(filePath);
          return {
            fileName: file,
            filePath: filePath,
            size: `${(stats.size / 1024).toFixed(2)} KB`,
            created: stats.birthtime.toISOString(),
            modified: stats.mtime.toISOString(),
          };
        })
        .sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime()); // Most recent first

      return {
        directory: outputDir,
        totalFiles: files.length,
        files: files,
      };
    } catch (error: any) {
      // this.logger.error(`Failed to list transaction files: ${error.message}`, error.stack);
      throw new Error(`Failed to list transaction files: ${error.message}`);
    }
  }
}
