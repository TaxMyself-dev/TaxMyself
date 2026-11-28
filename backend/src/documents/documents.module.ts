import { DocumentEmailTasks } from './document-email-tasks.service';
import { DocumentEmailTaskController, DocumentEmailTaskGuard } from './document-email-task.controller';
import { DocumentDraft } from './document-draft.entity';
import { DocumentDraftsService } from './document-drafts.service';
import { DocumentDraftsController } from './document-drafts.controller';
import { DocumentEmailSchedulerGuard } from './document-email-scheduler.guard';
import { DocumentEmailQueue } from './document-email-queue.service';
import { DocumentEmailSchedulerController } from './document-email-scheduler.controller';
import { DocumentSchedulerController } from '../document-ai/document-ai-scheduler.controller';
import { DocumentSchedulerGuard } from '../document-ai/document-ai-scheduler.guard';
import { EmailIntakeModule } from '../email-intake/email-intake.module';
import { EmailProcessingWorker } from '../email-intake/email-processing.worker';
import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm'
import { DocumentsService,  } from './documents.service';
import { DocumentsController } from './documents.controller';
import { SettingDocuments } from './settingDocuments.entity';
import { Documents } from './documents.entity';
import { Delegation } from 'src/delegation/delegation.entity';
import { DocLines } from './doc-lines.entity';
import { JournalEntry } from 'src/bookkeeping/jouranl-entry.entity';
import { JournalLine } from 'src/bookkeeping/jouranl-line.entity';
import { BookingAccount } from 'src/bookkeeping/account.entity';
import { AccountingSection } from 'src/bookkeeping/accounting-section.entity';
import { Category } from 'src/bookkeeping/category.entity';
import { SubCategory } from 'src/bookkeeping/sub-category.entity';
import { CatalogService } from 'src/bookkeeping/catalog.service';
import { CatalogContextService } from 'src/bookkeeping/catalog-context.service';
import { AccountCodeAllocatorService } from 'src/bookkeeping/account-code-allocator.service';
import { SharedService } from 'src/shared/shared.service';
import { FxRateService } from 'src/shared/fx-rate.service';
import { FxRate } from 'src/shared/fx-rate.entity';
import { Expense } from 'src/expenses/expenses.entity';
// TODO_FINTAX_REMOVE_LEGACY_TRANSACTIONS: wiring leftover — Transactions registered to satisfy SharedService injection. Not used by DocumentsService or BookkeepingService directly. Remove when SharedService is cleaned up.
import { Transactions } from 'src/transactions/transactions.entity';
import { BookkeepingService } from 'src/bookkeeping/bookkeeping.service';
import { DocPayments } from './doc-payments.entity';
import { Business } from 'src/business/business.entity';
import { BusinessService } from 'src/business/business.service';
import { MailModule } from 'src/mail/mail.module';
import { User } from 'src/users/user.entity';
import { ExtractedDocument } from './extracted-document.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { DocumentProcessorService } from './document-processor.service';
import { DocumentPairingService } from './document-pairing.service';
import { GoogleDriveModule } from '../google-drive/google-drive.module';
import { Supplier } from '../expenses/suppliers.entity';
import { UsersModule } from '../users/users.module';
import { BillingModule } from 'src/billing/billing.module';
import { ImportedDocument } from 'src/document-import/entities/imported-document.entity';
import { DocumentPdfRenderer } from './pdf/document-pdf-renderer.service';
import { DocumentPdfClient } from './pdf/document-pdf-client';
import { FillFasterSigner } from './pdf/fillfaster-signer.service';
import { IdentityImagesModule } from '../identity-images/identity-images.module';
import { ShaamInvoiceAllocationAttempt } from '../shaam/entities/shaam-invoice-allocation-attempt.entity';
import { InboxOcrCronService } from './inbox-ocr-cron.service';
import { ProtectedPdfModule } from '../protected-pdf/protected-pdf.module';
import { DocumentAiTaskController } from '../document-ai/document-ai-task.controller';
import { DocumentAiModule } from '../document-ai/document-ai.module';
import { DocumentAnalysisExecutor } from '../document-ai/document-ai.executor';
import { DOCUMENT_AI_PROVIDERS, DocumentAiWorker } from '../document-ai/document-ai.worker';
import { AnthropicDocumentProvider } from '../document-ai/anthropic-document.provider';
import { MatchingService } from '../reports/matching.service';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';


@Module({
  imports: [
    DocumentAiModule,
    TypeOrmModule.forFeature([FullTransactionCache]),
    ProtectedPdfModule,
    EmailIntakeModule,
    IdentityImagesModule,
    TypeOrmModule.forFeature([SettingDocuments, Documents, DocumentDraft, Expense, Transactions, DocLines, DocPayments, Business, Delegation, JournalEntry, JournalLine, BookingAccount, AccountingSection, Category, SubCategory, User, ExtractedDocument, Supplier, FxRate, SlimTransaction, ImportedDocument, ShaamInvoiceAllocationAttempt]),
    MailModule,
    GoogleDriveModule,
    forwardRef(() => UsersModule),
    forwardRef(() => BillingModule),
  ],
  controllers: [DocumentAiTaskController, DocumentDraftsController, DocumentsController, DocumentSchedulerController, DocumentEmailSchedulerController, DocumentEmailTaskController],
  providers: [
    AnthropicDocumentProvider,
    {provide:DOCUMENT_AI_PROVIDERS,useFactory:(provider:AnthropicDocumentProvider)=>[provider],inject:[AnthropicDocumentProvider]},
    {provide:DocumentAnalysisExecutor,useExisting:DocumentsService},
    DocumentAiWorker,
    DocumentSchedulerGuard,
    MatchingService,
    DocumentPdfClient,
    DocumentPdfRenderer,
    FillFasterSigner,
    DocumentEmailQueue,
    DocumentEmailTasks,
    DocumentEmailTaskGuard,
    DocumentEmailSchedulerGuard,
    DocumentsService,
    DocumentDraftsService,
    SharedService,
    FxRateService,
    BookkeepingService,
    CatalogService,
    CatalogContextService,
    AccountCodeAllocatorService,
    BusinessService,
    DocumentProcessorService,
    EmailProcessingWorker,
    DocumentPairingService,
    InboxOcrCronService,
  ],
  exports: [DocumentsService, DocumentDraftsService, DocumentPairingService], // The provider client is private to queued workers.
})
export class DocumentsModule {}
