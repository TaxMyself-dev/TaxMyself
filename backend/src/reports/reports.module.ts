import { GoogleDriveModule } from '../google-drive/google-drive.module';
import { EmailIntakeModule } from '../email-intake/email-intake.module';
//General
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SharedModule } from '../shared/shared.module';
//Entities
import { Expense } from '../expenses/expenses.entity';
import { ExtractedDocument } from '../documents/extracted-document.entity';
import { ClassifiedTransactions } from 'src/transactions/classified-transactions.entity';
import { Bill } from 'src/transactions/bill.entity';
import { Source } from 'src/transactions/source.entity';
import { Supplier } from '../expenses/suppliers.entity';
import { User } from '../users/user.entity';
import { Child } from '../users/child.entity';
import { Documents } from 'src/documents/documents.entity';
import { DocLines } from 'src/documents/doc-lines.entity';
import { Delegation } from 'src/delegation/delegation.entity';
//Controllers
import { TransactionsModule } from '../transactions/transactions.module';
import { HomeBetaController } from './home-beta.controller';
import { DocumentEstimateController } from './document-estimate.controller';
import { ReportsController } from './reports.controller';
//Services
import { ReportsService } from './reports.service';
import { ReportReviewService } from './report-review.service';
import { MatchingService } from './matching.service';
import { ExpensesModule } from '../expenses/expense.module';
import { UsersModule } from '../users/users.module';
import { DocumentsModule } from '../documents/documents.module';
import { BookkeepingModule } from '../bookkeeping/bookkeeping.module';
import { JournalEntry } from 'src/bookkeeping/jouranl-entry.entity';
import { JournalLine } from 'src/bookkeeping/jouranl-line.entity';
import { BookingAccount } from 'src/bookkeeping/account.entity';
import { DocPayments } from 'src/documents/doc-payments.entity';
import { Business } from 'src/business/business.entity';
import { SlimTransaction } from 'src/transactions/slim-transaction.entity';
import { FullTransactionCache } from 'src/transactions/full-transaction-cache.entity';
import { ReportWorkflow } from 'src/report-workflow/report-workflow.entity';
import { BillingModule } from '../billing/billing.module';
import { DepreciationModule } from '../depreciation/depreciation.module';
import { AdminGuard } from '../guards/admin.guard';

@Module({
  imports: [EmailIntakeModule, TransactionsModule,
    // Phase 4.6: the four legacy catalog entities are gone from this list —
    // no service provided here injects their repos anymore.
    TypeOrmModule.forFeature([Business, Expense,
                                      ClassifiedTransactions, Bill, Source, Supplier, User, Child, Documents, DocLines, DocPayments,
                                      Delegation, JournalEntry, JournalLine, BookingAccount,
                                      SlimTransaction, FullTransactionCache, ExtractedDocument, ReportWorkflow]),
    SharedModule,
    ExpensesModule,
    UsersModule,
    // DocumentsService is needed by ReportReviewService to trigger inbox
    // processing + per-row archive/reject. Imported (not re-provided) so we
    // share the same instance as DocumentsModule consumers.
    DocumentsModule,
    GoogleDriveModule,
    BookkeepingModule,
    BillingModule,
    DepreciationModule,
  ],
  controllers: [ReportsController, HomeBetaController, DocumentEstimateController],
  providers: [
    ReportsService,
    ReportReviewService,
    MatchingService,
    AdminGuard,
  ],
  exports: [ReportsService, ReportReviewService],
})
export class ReportsModule {}
