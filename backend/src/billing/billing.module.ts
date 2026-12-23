import { OwnerPaymentAttemptsService } from './services/owner-payment-attempts.service';
import { TrialActivation } from './services/trial-activation';
import { BillingTaskController, BillingTaskGuard, BillingChargeTaskGuard } from './billing-task.controller';
import { BillingTasksService } from './services/billing-tasks.service';
import { forwardRef, Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { TypeOrmModule } from '@nestjs/typeorm';

// External entities needed for FirebaseAuthGuard dependencies
import { User } from 'src/users/user.entity';
import { Delegation } from 'src/delegation/delegation.entity';

// Billing entities
import { SubscriptionPlan } from './entities/subscription-plan.entity';
import { Subscription } from './entities/subscription.entity';
import { PaymentMethod } from './entities/payment-method.entity';
import { CardcomWebhookLog } from './entities/cardcom-webhook-log.entity';
import { BillingEvent } from './entities/billing-event.entity';
import { BillingObligation } from './entities/billing-obligation.entity';
import { BillingAttempt } from './entities/billing-attempt.entity';
import { BillingAttemptObligation } from './entities/billing-attempt-obligation.entity';
import { PaymentMethodUpdateAttempt } from './entities/payment-method-update-attempt.entity';
import { BillingPayerProfile } from './entities/billing-payer-profile.entity';
import { Business } from 'src/business/business.entity';

// Guards
import { FirebaseAuthGuard } from 'src/guards/firebase-auth.guard';
import { SubscriptionGuard } from 'src/guards/subscription.guard';

// Controllers
import { BillingController } from './billing.controller';
import { CardcomWebhookController } from './cardcom-webhook.controller';
import { AdminBillingController } from './admin-billing.controller';

// Services
import { BillingService } from './services/billing.service';
import { BillingRefundService } from './services/billing-refund.service';
import { BillingPlanChangeService } from './services/billing-plan-change.service';
import { BillingCancellationService } from './services/billing-cancellation.service';
import { OpenBankingEnrollmentService } from './services/open-banking-enrollment.service';
import { BillingDebtService } from './services/billing-debt.service';
import { BillingEventService } from './services/billing-event.service';
import { BillingReceiptService } from './services/billing-receipt.service';
import { BillingIssuerConfigService } from './services/billing-issuer-config.service';
import { CardcomService } from './services/cardcom.service';
import { CardcomWebhookService } from './services/cardcom-webhook.service';
import { PricingService } from './services/pricing.service';
import { SubscriptionAccessService } from './services/subscription-access.service';
import { AdminBillingService } from './services/admin-billing.service';
import { AdminBillingResolutionService } from './services/admin-billing-resolution.service';
import { SubscriptionRenewalService } from './services/subscription-renewal.service';
import { BillingAttemptOrchestrationService } from './services/billing-attempt-orchestration.service';
import { BillingLifecycleService } from './services/billing-lifecycle.service';
import { BillingHostedCompletionService } from './services/billing-hosted-completion.service';
import { BillingCompletionRecoveryService } from './services/billing-completion-recovery.service';
import { BillingReconciliationService } from './services/billing-reconciliation.service';
import {
  BILLING_CARD_COM_EXECUTOR,
  BillingProviderRuntimeService,
} from './services/billing-provider-runtime.service';
import { BillingCardcomExecutorService } from './services/billing-cardcom-executor.service';
import { BillingPayerProfileService } from './services/billing-payer-profile.service';
import { BillingOverdueRecoveryService } from './services/billing-overdue-recovery.service';

// Modules
import { UsersModule } from 'src/users/users.module';
import { DocumentsModule } from 'src/documents/documents.module';
import { MailModule } from 'src/mail/mail.module';
import { BusinessModule } from 'src/business/business.module';

@Module({
  imports: [
    // 30-second timeout matches CardcomService; longer for slow Israeli payment gateway.
    HttpModule.register({ timeout: 30_000, maxRedirects: 3 }),
    forwardRef(() => UsersModule),
    DocumentsModule,
    MailModule,
    BusinessModule,
    TypeOrmModule.forFeature([
      // Billing entities
      SubscriptionPlan,
      Subscription,
      PaymentMethod,
      CardcomWebhookLog,
      BillingEvent,
      BillingObligation,
      BillingAttempt,
      BillingAttemptObligation,
      PaymentMethodUpdateAttempt,
      BillingPayerProfile,
      Business,
      // External entities required by FirebaseAuthGuard
      User,
      Delegation,
    ]),
  ],
  controllers: [
    BillingTaskController,
    BillingController,
    CardcomWebhookController,
    AdminBillingController,
  ],
  providers: [
    OwnerPaymentAttemptsService,
    TrialActivation,
    BillingTasksService,
    BillingTaskGuard,
    BillingChargeTaskGuard,
    BillingRefundService,
    FirebaseAuthGuard,
    BillingService,
    BillingPlanChangeService,
    BillingCancellationService,
    OpenBankingEnrollmentService,
    BillingDebtService,
    BillingEventService,
    BillingReceiptService,
    BillingIssuerConfigService,
    CardcomService,
    CardcomWebhookService,
    PricingService,
    SubscriptionAccessService,
    AdminBillingService,
    AdminBillingResolutionService,
    SubscriptionRenewalService,
    BillingAttemptOrchestrationService,
    BillingLifecycleService,
    BillingHostedCompletionService,
    BillingCompletionRecoveryService,
    BillingReconciliationService,
    BillingProviderRuntimeService,
    BillingCardcomExecutorService,
    BillingPayerProfileService,
    BillingOverdueRecoveryService,
    {
      provide: BILLING_CARD_COM_EXECUTOR,
      useExisting: BillingCardcomExecutorService,
    },
    SubscriptionGuard,
  ],
  exports: [
    TrialActivation,
    OpenBankingEnrollmentService,
    BillingService,
    BillingAttemptOrchestrationService,
    BillingLifecycleService,
    SubscriptionAccessService,
    SubscriptionGuard,
  ],
})
export class BillingModule {}
