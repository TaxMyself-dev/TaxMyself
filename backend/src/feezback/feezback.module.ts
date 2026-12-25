import { BANK_HISTORY } from '../trial-history.service';
import { OpenBankingTermsService } from './open-banking-terms.service';
import { FeezbackCacheCleanupService } from './feezback-cache-cleanup.service';
import { FeezbackDisconnectionService } from './feezback-disconnection.service';
import { forwardRef, Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FeezbackController } from './feezback.controller';
import { FeezbackService } from './feezback.service';
import { FeezbackJwtService } from './feezback-jwt.service';
import { FeezbackAuthService } from './core/feezback-auth.service';
import { FeezbackHttpClient } from './core/feezback-http.client';
import { FeezbackApiService } from './api/feezback-api.service';
import { FeezbackConsentApiService } from './consent/feezback-consent-api.service';
import { Delegation } from '../delegation/delegation.entity';
import { User } from '../users/user.entity';
import { Source } from '../transactions/source.entity';
import { UsersModule } from '../users/users.module';
import { SharedService } from 'src/shared/shared.service';
import { Business } from 'src/business/business.entity';
import { Child } from 'src/users/child.entity';
import { Expense } from 'src/expenses/expenses.entity';
import { SettingDocuments } from 'src/documents/settingDocuments.entity';
import { FeezbackWebhookRouterModule } from './router/feezback-webhook-router.module';
import { TransactionsModule } from '../transactions/transactions.module';
import { BillingModule } from '../billing/billing.module';
import { MailModule } from '../mail/mail.module';
import { FeezbackLifecycle } from './lifecycle/feezback-lifecycle.entity';
import { FeezbackLifecycleService } from './lifecycle/feezback-lifecycle.service';
import { FeezbackLifecycleController } from './lifecycle/feezback-lifecycle.controller';
import { FeezbackLifecycleSubscriber } from './lifecycle/feezback-lifecycle.subscriber';

@Module({
  imports: [
    HttpModule.register({
      timeout: 90000, // 90 seconds timeout for all requests
      maxRedirects: 5,
    }),
    TypeOrmModule.forFeature([Delegation, User, Child, Expense, Business, SettingDocuments, Source, FeezbackLifecycle]),
    forwardRef(() => UsersModule),
    FeezbackWebhookRouterModule,
    forwardRef(() => TransactionsModule),
    forwardRef(() => BillingModule),
    MailModule,
  ],
  controllers: [FeezbackController, FeezbackLifecycleController],
  providers: [
    OpenBankingTermsService,
    { provide: BANK_HISTORY, useExisting: FeezbackService },
    FeezbackLifecycleService,
    FeezbackLifecycleSubscriber,
    FeezbackCacheCleanupService,
    FeezbackDisconnectionService,
    FeezbackService,
    FeezbackJwtService,
    FeezbackAuthService,
    FeezbackHttpClient,
    FeezbackApiService,
    FeezbackConsentApiService,
    SharedService,
  ],
  exports: [BANK_HISTORY, FeezbackService, FeezbackApiService, FeezbackLifecycleService],
})
export class FeezbackModule { }
