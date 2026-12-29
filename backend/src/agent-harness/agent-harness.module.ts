import { IntegrationsModule } from '../integrations/integrations.module';
import { PreviewCatalog } from '../classification-preview/preview-catalog';
import { ClassificationPreviewController } from '../classification-preview/preview.controller';
import { ClassificationPreviewService } from '../classification-preview/preview.service';
import { PurposePreviewModel } from '../classification-preview/preview.model';
import {UnderstandingPreviewService} from '../agent-onboarding/understanding-preview.service';
import { OnboardingController, OnboardingAiGuard, SetupOwnerGuard } from '../agent-onboarding/onboarding.controller';
import { OnboardingService } from '../agent-onboarding/onboarding.service';
import { SetupController } from '../agent-onboarding/setup.controller';
import { AgentMediaEstimate } from './agent-media-estimate';
import { ProtectedPdfModule } from '../protected-pdf/protected-pdf.module';

import { AgentDocumentsService } from './agent-documents.service';
import { AgentDocumentOperation } from './agent-document-operation.entity';
import { Module } from '@nestjs/common';
import { AgentAiGuard } from './agent-ai.guard';
import { AutoClassificationService } from '../auto-classification/auto-classification.service';
import { AutoClassificationModel } from '../auto-classification/auto-classification.model';
import { AutoClassificationController } from '../auto-classification/auto-classification.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccountantTasksModule } from 'src/accountant-tasks/accountant-tasks.module';
import { BillingModule } from 'src/billing/billing.module';
import { BookkeepingModule } from 'src/bookkeeping/bookkeeping.module';
import { BusinessModule } from 'src/business/business.module';
import { ClientsModule } from 'src/clients/clients.module';
import { Delegation } from 'src/delegation/delegation.entity';
import { DocumentsModule } from 'src/documents/documents.module';
import { ExpensesModule } from 'src/expenses/expense.module';
import { ReportWorkflowModule } from 'src/report-workflow/report-workflow.module';
import { ReportsModule } from 'src/reports/reports.module';
import { SharedModule } from 'src/shared/shared.module';
import { TransactionsModule } from 'src/transactions/transactions.module';
import { User } from 'src/users/user.entity';
import { AgentBooksService } from './agent-books.service';
import { AgentClassificationService } from './agent-classification.service';
import { FeezbackModule } from '../feezback/feezback.module';
import { AgentDomainService } from './agent-domain.service';
import { AgentHarnessController } from './agent-harness.controller';
import { AgentHarnessService } from './agent-harness.service';

// The agent harness (backend/agent, KT-089): serves /api/agent/* through the
// agent package after FirebaseAuthGuard. Delegation and User are for the guard;
// the other modules back the agent's read-only domain tools
// (AgentDomainService: expenses; AgentBooksService: transactions, issued
// documents, categories, clients and reports).
@Module({
  imports: [
    TypeOrmModule.forFeature([Delegation, User, AgentDocumentOperation]),
    IntegrationsModule,
    FeezbackModule,
    ExpensesModule,
    BusinessModule,
    TransactionsModule,
    DocumentsModule,
    ClientsModule,
    BookkeepingModule,
    ReportsModule,
    ReportWorkflowModule,
    AccountantTasksModule,
    BillingModule,
    SharedModule,
    ProtectedPdfModule,
  ],
  controllers: [ClassificationPreviewController, AgentHarnessController, OnboardingController, AutoClassificationController, SetupController],
  providers: [PreviewCatalog, ClassificationPreviewService, PurposePreviewModel, AutoClassificationService, AutoClassificationModel,
    OnboardingService,
    UnderstandingPreviewService,
    OnboardingAiGuard,
    SetupOwnerGuard,
    AgentAiGuard,
    AgentHarnessService,
    AgentMediaEstimate,
    AgentDomainService,
    AgentBooksService,
    AgentClassificationService,
    AgentDocumentsService,
  ],
})
export class AgentHarnessModule {}
