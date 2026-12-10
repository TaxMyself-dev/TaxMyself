import {
  Body,
  Delete,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { FirebaseAuthGuard } from 'src/guards/firebase-auth.guard';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import { UsersService } from 'src/users/users.service';
import { AdminBillingService } from './services/admin-billing.service';
import { CreatePlanDto } from './dtos/admin/create-plan.dto';
import { UpdateSubscriptionPricingDto } from './dtos/admin/update-subscription-pricing.dto';
import { UpdateSubscriptionCatalogDto } from './dtos/admin/update-subscription-catalog.dto';
import { UpdatePlanDto } from './dtos/admin/update-plan.dto';
import { UpdateSubscriptionDiscountDto } from './dtos/admin/update-subscription-discount.dto';
import { UpdateSubscriptionTrialEndDto } from './dtos/admin/update-subscription-trial-end.dto';
import { UpdateSubscriptionPlanDto } from './dtos/admin/update-subscription-plan.dto';
import { UpdateSubscriptionBillingAccessModeDto } from './dtos/admin/update-subscription-billing-access-mode.dto';
import { ResolveBillingAttemptDto } from './dtos/admin/resolve-billing-attempt.dto';
import { AdminBillingResolutionService } from './services/admin-billing-resolution.service';
import { Optional } from '@nestjs/common';
import { BillingRefundService } from './services/billing-refund.service';
import { CreateRefundDto, ResolveRefundDto } from './dtos/admin/refund.dto';
import { Response } from 'express';
import { SettleDebtDto } from './dtos/admin/settle-debt.dto';
import { OneOffChargeDto } from './dtos/admin/one-off-charge.dto';

@Controller('admin/billing')
@UseGuards(FirebaseAuthGuard)
export class AdminBillingController {
  constructor(
    private readonly adminBillingService: AdminBillingService,
    private readonly usersService: UsersService,
    @Optional() private readonly resolution?: AdminBillingResolutionService,
    @Optional() private readonly refunds?: BillingRefundService,
  ) {}

  @Get('subscriptions/:id/debt-settlement')
  async debtSettlementPreview(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.previewDebtSettlement(id);
  }

  @Post('subscriptions/:id/debt-settlement/saved-card')
  @HttpCode(HttpStatus.OK)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async settleDebtWithSavedCard(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SettleDebtDto,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.settleDebtWithSavedCard(
      id,
      request.user?.actorFirebaseId ?? request.user!.firebaseId,
      dto.obligationIds,
      dto.recoveryQuote,
    );
  }

  @Post('subscriptions/:id/one-off-charge')
  @HttpCode(HttpStatus.OK)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async oneOffCharge(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: OneOffChargeDto,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.createOneOffCharge(
      id,
      request.user?.actorFirebaseId ?? request.user!.firebaseId,
      dto,
    );
  }

  @Get('subscriptions/:id/refunds')
  async refundContext(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number) {
    await this.assertAdmin(request);
    return this.refunds!.context(id);
  }

  @Get('subscriptions/:id/refunds/:attemptId/document')
  async refundDocument(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number,
    @Param('attemptId', ParseIntPipe) attemptId: number, @Res() res: Response) {
    await this.assertAdmin(request);
    const doc = await this.refunds!.document(id, attemptId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="credit-${attemptId}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(doc.buffer);
  }

  @Post('subscriptions/:id/refunds')
  @HttpCode(HttpStatus.OK)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async createRefund(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateRefundDto) {
    await this.assertAdmin(request);
    return this.refunds!.create(id, request.user?.actorFirebaseId ?? request.user!.firebaseId, dto);
  }

  @Post('subscriptions/:id/refunds/:attemptId/resolve')
  @HttpCode(HttpStatus.OK)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async resolveRefund(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number,
    @Param('attemptId', ParseIntPipe) attemptId: number, @Body() dto: ResolveRefundDto) {
    await this.assertAdmin(request);
    return this.refunds!.resolve(id, attemptId, request.user?.actorFirebaseId ?? request.user!.firebaseId, dto);
  }

  @Post('subscriptions/:id/refunds/:attemptId/check-provider')
  @HttpCode(HttpStatus.OK)
  async checkRefundProvider(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number,
    @Param('attemptId', ParseIntPipe) attemptId: number) {
    await this.assertAdmin(request);
    return this.refunds!.checkProvider(id, attemptId);
  }

  // ─── Plans ──────────────────────────────────────────────────────────────────

  @Get('plans')
  async getPlans(@Req() request: AuthenticatedRequest) {
    await this.assertAdmin(request);
    return this.adminBillingService.findAllPlans();
  }

  @Post('plans')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async createPlan(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreatePlanDto,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.createPlan(dto, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  @Patch('plans/:id')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async updatePlan(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePlanDto,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.updatePlan(id, dto, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  @Patch('plans/:id/deactivate')
  @HttpCode(HttpStatus.OK)
  async deactivatePlan(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.deactivatePlan(id, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  @Patch('plans/:id/activate')
  @HttpCode(HttpStatus.OK)
  async activatePlan(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.activatePlan(id, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  @Get('plans/:id/impact')
  async planImpact(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number) {
    await this.assertAdmin(request);
    return this.adminBillingService.planImpact(id);
  }

  @Delete('plans/:id')
  async deletePlan(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number) {
    await this.assertAdmin(request);
    return this.adminBillingService.deletePlan(id, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  @Patch('subscriptions/:id/catalog')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async updateSubscriptionCatalog(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSubscriptionCatalogDto,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.updateSubscriptionCatalog(id, dto, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  @Get('subscriptions/:id/pricing')
  async subscriptionPricing(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number) {
    await this.assertAdmin(request);
    return this.adminBillingService.getSubscriptionPricing(id);
  }

  @Patch('subscriptions/:id/pricing')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async updatePricing(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSubscriptionPricingDto) {
    await this.assertAdmin(request);
    return this.adminBillingService.updateSubscriptionPricing(id, dto, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  // ─── Subscriptions ───────────────────────────────────────────────────────────

  @Get('subscriptions')
  async getSubscriptions(
    @Req() request: AuthenticatedRequest,
    @Query('includeDemo') includeDemo?: string,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.findAllSubscriptions(includeDemo === 'true');
  }

  /**
   * GET /admin/billing/subscriptions/:id/unresolved-attempts
   *
   * Read-only, sanitized UNKNOWN / MANUAL_REVIEW attempts of one subscription,
   * newest first. Loaded lazily when the admin drawer opens.
   */
  @Get('subscriptions/:id/unresolved-attempts')
  async getUnresolvedBillingAttempts(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.findUnresolvedBillingAttempts(id);
  }

  @Post('subscriptions/:id/attempts/:attemptId/resolve')
  @HttpCode(HttpStatus.OK)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async resolveAttempt(@Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number, @Param('attemptId', ParseIntPipe) attemptId: number,
    @Body() dto: ResolveBillingAttemptDto) {
    await this.assertAdmin(request);
    return this.resolution!.resolve(id, attemptId,
      request.user?.actorFirebaseId ?? request.user!.firebaseId, dto);
  }

  @Patch('subscriptions/:id/discount')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async updateSubscriptionDiscount(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSubscriptionDiscountDto,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.updateSubscriptionDiscount(id, dto, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  @Patch('subscriptions/:id/trial-end')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async updateSubscriptionTrialEnd(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSubscriptionTrialEndDto,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.updateSubscriptionTrialEnd(id, dto, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  @Patch('subscriptions/:id/plan')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async updateSubscriptionPlan(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSubscriptionPlanDto,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.updateSubscriptionPlan(id, dto, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  @Patch('subscriptions/:id/access-mode')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async updateSubscriptionBillingAccessMode(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSubscriptionBillingAccessModeDto,
  ) {
    await this.assertAdmin(request);
    const actorFirebaseId = request.user?.actorFirebaseId ?? request.user!.firebaseId;
    return this.adminBillingService.updateSubscriptionBillingAccessMode(
      id,
      dto,
      actorFirebaseId,
    );
  }

  /**
   * POST /admin/billing/subscriptions/:id/renew
   *
   * Manual test trigger for the monthly renewal flow — runs the exact same
   * row-locked charge-by-token logic the daily cron uses, for one subscription.
   * Safe to call on a subscription that isn't due yet (returns outcome:'skipped').
   */
  @Post('subscriptions/:id/renew')
  @HttpCode(HttpStatus.OK)
  async triggerSubscriptionRenewal(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.triggerSubscriptionRenewal(id);
  }

  /**
   * POST /admin/billing/renewals/run-due
   *
   * Manual test trigger for the full daily renewal batch — runs
   * SubscriptionRenewalService.processDueRenewals(), the exact same method the
   * 03:00 Asia/Jerusalem cron calls. Finds every subscription with
   * status=ACTIVE AND nextBillingDate<=NOW() and charges each one through the
   * same row-locked, idempotent flow. May trigger real CardCom charges.
   */
  @Post('renewals/run-due')
  @HttpCode(HttpStatus.OK)
  async runDueRenewals(@Req() request: AuthenticatedRequest) {
    await this.assertAdmin(request);
    return this.adminBillingService.triggerDueRenewalsRun();
  }

  // ─── Receipt failures (manual resolution) ────────────────────────────────────

  /** Admin-only delivery of an existing payment/renewal invoice PDF. */
  @Post('receipts/:billingEventId/resend-email')
  @HttpCode(HttpStatus.OK)
  async resendReceiptEmail(@Req() request: AuthenticatedRequest,
    @Param('billingEventId', ParseIntPipe) eventId: number) {
    await this.assertAdmin(request);
    return this.adminBillingService.resendReceiptEmail(eventId, request.user?.actorFirebaseId ?? request.user!.firebaseId);
  }

  /** Missing invoices and existing invoices whose email is not marked sent. */
  @Get('receipts/pending')
  async getPendingReceiptFailures(@Req() request: AuthenticatedRequest) {
    await this.assertAdmin(request);
    return this.adminBillingService.findPendingReceiptFailures();
  }

  /**
   * POST /admin/billing/receipts/:billingEventId/generate
   *
   * Manually runs the exact same receipt-creation pipeline the webhook/renewal
   * flows use automatically, for one specific failed charge event. On success
   * the subscription is immediately un-blocked from further payments.
   */
  @Post('receipts/:billingEventId/generate')
  @HttpCode(HttpStatus.OK)
  async generateReceiptForEvent(
    @Req() request: AuthenticatedRequest,
    @Param('billingEventId', ParseIntPipe) billingEventId: number,
  ) {
    await this.assertAdmin(request);
    return this.adminBillingService.generateReceiptForEvent(billingEventId);
  }

  // ─── Admin guard ────────────────────────────────────────────────────────────

  /**
   * Checks the REAL authenticated caller's admin role, never the effective
   * `request.user.firebaseId` — FirebaseAuthGuard rewrites that field to the
   * selected client's id during accountant delegation or admin
   * impersonation. Using it here would let a non-admin accountant who is
   * merely delegated to an admin's own client account reach every admin
   * billing endpoint (plan CRUD, discounts, forced renewals for ANY
   * subscription id). `actorFirebaseId` is never rewritten and is the only
   * trustworthy source for "who is actually calling this".
   */
  private async assertAdmin(request: AuthenticatedRequest): Promise<void> {
    const firebaseId = request.user?.actorFirebaseId ?? request.user?.firebaseId;
    if (!firebaseId) throw new ForbiddenException('לא אותחל משתמש');
    const isAdmin = await this.usersService.isAdmin(firebaseId);
    if (!isAdmin) throw new ForbiddenException('גישה מותרת רק למנהל');
  }
}
