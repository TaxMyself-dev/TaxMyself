import { OwnerPaymentAttemptsService } from './services/owner-payment-attempts.service';
import { OwnerPaymentActionDto } from './dtos/owner-payment-action.dto';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Logger,
  NotFoundException,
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
import { Response } from 'express';
import { FirebaseAuthGuard } from 'src/guards/firebase-auth.guard';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import { BillingService } from './services/billing.service';
import { CheckoutPreviewDto } from './dtos/checkout-preview.dto';
import { CreateCheckoutDto } from './dtos/create-checkout.dto';
import { CancelPlanChangeDto } from './dtos/cancel-plan-change.dto';
import { CancelSubscriptionDto } from './dtos/cancel-subscription.dto';
import { BillingMutationActorContext } from './services/billing-attempt-orchestration.service';
import { OpenBankingEnrollmentService } from './services/open-banking-enrollment.service';
import { OpenBankingEnrollmentDto, CancelOpenBankingEnrollmentDto } from './dtos/open-banking-enrollment.dto';
import { Optional } from '@nestjs/common';
import { BillingPayerProfileService } from './services/billing-payer-profile.service';
import { UpdateBillingPayerProfileDto } from './dtos/billing-payer-profile.dto';
import { BillingOverdueRecoveryService } from './services/billing-overdue-recovery.service';

@Controller('billing')
export class BillingController {
  private readonly logger = new Logger(BillingController.name);

  constructor(private readonly billingService: BillingService,
    @Optional() private readonly enrollment?: OpenBankingEnrollmentService,
    @Optional() private readonly payerProfiles?: BillingPayerProfileService,
    @Optional() private readonly overdueRecovery?: BillingOverdueRecoveryService,
    @Optional() private readonly ownerPayments?: OwnerPaymentAttemptsService) {}

  /** Owner reads are local only. Provider checks require the explicit action endpoint. */
  @Get('payment-attempts')
  @UseGuards(FirebaseAuthGuard)
  paymentAttempts(@Req() request: AuthenticatedRequest) {
    return this.ownerPayments!.list(this.assertDirectOwner(request));
  }

  @Post('payment-attempts/:id/action')
  @UseGuards(FirebaseAuthGuard)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  paymentAttemptAction(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number,
    @Body() dto: OwnerPaymentActionDto) {
    return this.ownerPayments!.act(this.assertDirectOwner(request), id, dto.action, dto.expectedStateVersion, dto.confirmNotFoundCancellation);
  }

  @Get('payer-profile')
  @UseGuards(FirebaseAuthGuard)
  async getPayerProfile(@Req() request: AuthenticatedRequest) {
    const actor = this.assertDirectOwner(request);
    return this.payerProfiles!.getForOwner(actor.subjectFirebaseId);
  }

  @Patch('payer-profile')
  @UseGuards(FirebaseAuthGuard)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async updatePayerProfile(
    @Req() request: AuthenticatedRequest,
    @Body() dto: UpdateBillingPayerProfileDto,
  ) {
    const actor = this.assertDirectOwner(request);
    return this.payerProfiles!.updateForOwner(actor.subjectFirebaseId, dto);
  }

  private assertDirectOwner(request: AuthenticatedRequest): BillingMutationActorContext {
    const actor = this.buildOwnerMutationActor(request);
    if (
      actor.isDelegatedAccess || actor.isAdminImpersonation ||
      !actor.actorFirebaseId || actor.actorFirebaseId !== actor.subjectFirebaseId
    ) {
      throw new ForbiddenException('Billing payer details may be changed only by the account owner');
    }
    return actor;
  }

  @Get('open-banking/enrollment')
  @UseGuards(FirebaseAuthGuard)
  enrollmentOptions(@Req() request: AuthenticatedRequest) {
    return this.enrollment!.options(this.buildOwnerMutationActor(request).subjectFirebaseId);
  }

  @Post('open-banking/enrollment')
  @UseGuards(FirebaseAuthGuard)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  prepareEnrollment(@Req() request: AuthenticatedRequest, @Body() dto: OpenBankingEnrollmentDto) {
    return this.enrollment!.prepare(this.buildOwnerMutationActor(request), dto.planId, dto.quote);
  }

  @Post('open-banking/enrollment/cancel')
  @UseGuards(FirebaseAuthGuard)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  cancelEnrollment(@Req() request: AuthenticatedRequest, @Body() dto: CancelOpenBankingEnrollmentDto) {
    return this.enrollment!.cancel(this.buildOwnerMutationActor(request), dto.expectedEventId, dto.planId);
  }

  /**
   * Single source of the owner-mutation actor context for every billing
   * money/state-changing endpoint. `actorFirebaseId` is always the request's
   * real verified caller (FirebaseAuthGuard's `request.user.actorFirebaseId`,
   * never rewritten by delegation/admin impersonation) — never
   * `request.user.firebaseId`, which IS rewritten to the client's id during
   * impersonation. Comparing the rewritten id to itself would always pass,
   * which is exactly the bypass BillingService.assertBillingOwnerMutation
   * exists to close.
   */
  private buildOwnerMutationActor(
    request: AuthenticatedRequest,
  ): BillingMutationActorContext {
    const subjectFirebaseId = request.user?.firebaseId;
    if (!subjectFirebaseId)
      throw new NotFoundException('User not found in request');
    return {
      actorFirebaseId: request.user?.actorFirebaseId ?? null,
      subjectFirebaseId,
      isDelegatedAccess: request.isDelegatedAccess === true,
      isAdminImpersonation: request.isAdminImpersonation === true,
    };
  }

  /**
   * GET /billing/plans
   *
   * Protected. Returns all active, public subscription plans sorted by
   * displayOrder, each annotated with the price effective for the
   * authenticated user's billing business type (see PricingService).
   */
  @Get('plans')
  @UseGuards(FirebaseAuthGuard)
  getPlans(@Req() request: AuthenticatedRequest) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');
    return this.billingService.getPlans(firebaseId);
  }

  /**
   * GET /billing/me
   *
   * Protected. Returns the current user's full billing state.
   * Returns a "no subscription" shape if the user has not started a trial yet.
   */
  @Get('me')
  @UseGuards(FirebaseAuthGuard)
  async getMyBillingState(@Req() request: AuthenticatedRequest, @Query('checkoutLowProfileId') checkoutLowProfileId?: string) {
    if (checkoutLowProfileId && (checkoutLowProfileId.length > 255 || !/^[a-zA-Z0-9-]+$/.test(checkoutLowProfileId))) {
      throw new BadRequestException('Invalid checkout identifier');
    }
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');
    return this.billingService.getMyBillingState(
      firebaseId,
      request.isDelegatedAccess === true,
      request.isAdminImpersonation === true,
      checkoutLowProfileId,
    );
  }

  /**
   * POST /billing/trial
   *
   * Protected. Idempotent — creates a trial subscription if one does not exist.
   */
  @Post('trial')
  @UseGuards(FirebaseAuthGuard)
  async ensureTrial(@Req() request: AuthenticatedRequest) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');
    return this.billingService.ensureTrialSubscription(firebaseId);
  }

  /**
   * POST /billing/resolve-missing-subscription
   *
   * Protected by Firebase auth only (deliberately NOT SubscriptionGuard —
   * this exists specifically to be callable when there is no subscription
   * row at all). Distinct from POST /billing/trial: this always resolves to
   * TRIAL_EXPIRED (payment required), never a working trial, because
   * reaching this state means something went wrong upstream, not that the
   * caller is a legitimate new signup. Idempotent.
   */
  @Post('resolve-missing-subscription')
  @UseGuards(FirebaseAuthGuard)
  async resolveMissingSubscription(@Req() request: AuthenticatedRequest) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');
    return this.billingService.provisionExpiredSubscription(firebaseId);
  }

  /** Materializes silently overdue ACTIVE debt without contacting CardCom. */
  @Post('overdue/prepare')
  @UseGuards(FirebaseAuthGuard)
  prepareOverdueRecovery(@Req() request: AuthenticatedRequest) {
    return this.overdueRecovery!.prepare(this.assertDirectOwner(request));
  }

  /**
   * POST /billing/checkout/preview
   *
   * Protected. Calculates the final price without creating a session or charging.
   * Body: { planId: number }
   */
  @Post('checkout/preview')
  @UseGuards(FirebaseAuthGuard)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  previewCheckout(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CheckoutPreviewDto,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');
    return this.billingService.previewCheckout(firebaseId, dto, this.buildOwnerMutationActor(request));
  }

  /**
   * POST /billing/checkout
   *
   * Protected. Calls CardCom LowProfile/Create and returns the hosted payment page URL.
   * Subscription activation happens exclusively via the CardCom webhook handler.
   *
   * Returns: { paymentUrl, finalAmountAgorot, currency }
   * Body: { planId: number }
   */
  @Post('checkout')
  @UseGuards(FirebaseAuthGuard)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  createCheckout(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateCheckoutDto,
  ) {
    return this.billingService.createCheckout(
      this.buildOwnerMutationActor(request),
      dto,
    );
  }

  /** Re-checks and resumes the one existing hosted debt checkout. */
  @Post('checkout/continue')
  @UseGuards(FirebaseAuthGuard)
  continueCheckout(@Req() request: AuthenticatedRequest) {
    return this.billingService.continueRecoveryCheckout(
      this.buildOwnerMutationActor(request),
    );
  }

  /** Read-only resolution of the owner's existing hosted checkout. */
  @Get('checkout/status')
  @UseGuards(FirebaseAuthGuard)
  checkoutStatus(
    @Req() request: AuthenticatedRequest,
    @Query('lowProfileId') lowProfileId?: string,
  ) {
    if (lowProfileId && (lowProfileId.length > 255 || !/^[a-zA-Z0-9-]+$/.test(lowProfileId))) {
      throw new BadRequestException('Invalid checkout identifier');
    }
    return this.billingService.getCheckoutResolution(
      this.assertDirectOwner(request),
      lowProfileId,
    );
  }

  @Post('subscription/cancel')
  @UseGuards(FirebaseAuthGuard)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  cancelSubscription(@Req() request: AuthenticatedRequest, @Body() dto: CancelSubscriptionDto) {
    return this.billingService.cancelSubscription(this.buildOwnerMutationActor(request), dto);
  }

  @Post('subscription/cancellation/withdraw')
  @UseGuards(FirebaseAuthGuard)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  withdrawSubscriptionCancellation(@Req() request: AuthenticatedRequest, @Body() dto: CancelPlanChangeDto) {
    return this.billingService.withdrawSubscriptionCancellation(this.buildOwnerMutationActor(request), dto.expectedEventId);
  }

  @Post('plan-change/cancel')
  @UseGuards(FirebaseAuthGuard)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  cancelScheduledPlanChange(@Req() request: AuthenticatedRequest, @Body() dto: CancelPlanChangeDto) {
    return this.billingService.cancelScheduledPlanChange(this.buildOwnerMutationActor(request), dto.expectedEventId);
  }

  /**
   * POST /billing/change-payment-method
   *
   * Protected. Starts the "replace saved card" flow. Creates a CardCom LowProfile
   * with Operation=CreateTokenOnly (J2) — a NEW token is created WITHOUT charging.
   * No request body; the subscription is resolved from the authenticated user.
   *
   * Allowed only for ACTIVE / PAST_DUE subscriptions. Returns
   * { paymentUrl, lowProfileId } — both refer to the SAME LowProfile deal:
   * lowProfileId initializes the embedded Open Fields dialog, paymentUrl is the
   * hosted-page redirect kept as fallback. The saved payment_method is updated
   * later via the CardCom webhook.
   */
  @Post('change-payment-method')
  @UseGuards(FirebaseAuthGuard)
  changePaymentMethod(@Req() request: AuthenticatedRequest) {
    return this.billingService.changePaymentMethod(
      this.buildOwnerMutationActor(request),
    );
  }

  /**
   * GET /billing/change-payment-method/status?lowProfileId=…
   *
   * Protected. Terminal state of ONE change-payment-method attempt, addressed by
   * the LowProfileId returned from POST /billing/change-payment-method.
   *
   * Returns { lowProfileId, status: PENDING|SUCCESS|FAILED, last4, brand,
   * failureReason, reconciled }. 404 if the LowProfileId is unknown or belongs
   * to another user.
   *
   * Safe to poll: PENDING is side-effect-free until the attempt has gone
   * unanswered past the reconciliation threshold, at which point this pulls the
   * result from CardCom itself (idempotently — see
   * CardcomWebhookService.reconcileChangePaymentMethod).
   */
  @Get('change-payment-method/status')
  @UseGuards(FirebaseAuthGuard)
  getChangePaymentMethodStatus(
    @Req() request: AuthenticatedRequest,
    @Query('lowProfileId') lowProfileId: string,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');
    if (!lowProfileId || typeof lowProfileId !== 'string') {
      throw new BadRequestException('lowProfileId is required');
    }
    return this.billingService.getChangePaymentMethodStatus(firebaseId, lowProfileId);
  }

  /**
   * GET /billing/payments
   *
   * Protected. Returns the authenticated user's payment history (successful and
   * failed payments/renewals), newest first, for the "My Subscription" tab.
   */
  @Get('payments')
  @UseGuards(FirebaseAuthGuard)
  getPaymentHistory(@Req() request: AuthenticatedRequest) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');
    return this.billingService.getUserPaymentHistory(firebaseId);
  }

  /**
   * GET /billing/payments/:eventId/receipt
   *
   * Protected. Streams the receipt PDF for a payment event the user owns.
   * Reuses DocumentsService.getBillingReceiptPdf — no new download logic.
   */
  @Get('payments/:eventId/receipt')
  @UseGuards(FirebaseAuthGuard)
  async downloadReceipt(
    @Req() request: AuthenticatedRequest,
    @Param('eventId', ParseIntPipe) eventId: number,
    @Res() res: Response,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');

    const receipt = await this.billingService.getPaymentReceiptPdf(firebaseId, eventId);
    const fileName = `${receipt.docType}_${receipt.docNumber}_${receipt.generalDocIndex}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(receipt.buffer);
  }

  /**
   * POST /billing/events/:eventId/receipt/resend-email
   *
   * Protected. Re-sends the receipt email for a PAYMENT_SUCCESS event that
   * the authenticated user owns. Reuses the existing Firebase PDF — no
   * regeneration. Returns { sent, error? }.
   *
   * Frontend: show [שלח שוב] when receiptDocId != null && receiptEmailSent === false.
   */
  @Post('events/:eventId/receipt/resend-email')
  @UseGuards(FirebaseAuthGuard)
  resendReceiptEmail(
    @Req() request: AuthenticatedRequest,
    @Param('eventId', ParseIntPipe) eventId: number,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');
    return this.billingService.resendReceiptEmail(firebaseId, eventId);
  }

  /**
   * POST /billing/events/:eventId/receipt/generate
   *
   * Protected. Generates the missing receipt for a PAYMENT_SUCCESS event whose
   * document was never created (INVOICE_FAILED case). Idempotent: if a receipt
   * document already exists for the event, skips creation and only resends the
   * email. Never creates a duplicate document.
   *
   * Returns { created, sent, error? }.
   *
   * Frontend: show [הפק חשבונית] when receiptDocId == null && receiptFailed === true.
   */
  @Post('events/:eventId/receipt/generate')
  @UseGuards(FirebaseAuthGuard)
  generateMissingReceipt(
    @Req() request: AuthenticatedRequest,
    @Param('eventId', ParseIntPipe) eventId: number,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new NotFoundException('User not found in request');
    return this.billingService.generateMissingReceipt(firebaseId, eventId);
  }

}
