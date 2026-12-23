import { EmailRunLifecycleService } from './email-run-lifecycle.service';
import { EmailProcessingWake } from './email-processing-wake';
import { DocumentAiModule } from '../document-ai/document-ai.module';
import { DocumentRetryService } from './document-retry.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Business } from '../business/business.entity';
import { ImportedDocument } from '../document-import/entities/imported-document.entity';
import { GoogleDriveModule } from '../google-drive/google-drive.module';
import { ProtectedPdfModule } from '../protected-pdf/protected-pdf.module';
import { EmailIntakeStore } from './email-intake.store';
import { EmailIntakeStorage } from './email-intake.storage';
import { EmailRoutingService } from './email-routing.service';
@Module({
  imports: [
    DocumentAiModule,
    TypeOrmModule.forFeature([Business, ImportedDocument]),
    GoogleDriveModule,
    ProtectedPdfModule,
  ],
  providers: [
    EmailRunLifecycleService,
    EmailProcessingWake,
    DocumentRetryService,
    EmailIntakeStore,
    EmailIntakeStorage,
    EmailRoutingService,
  ],
  exports: [
    EmailRunLifecycleService,
    EmailProcessingWake,
    DocumentRetryService,
    EmailIntakeStore,
    EmailIntakeStorage,
    EmailRoutingService,
  ],
})
export class EmailIntakeModule {}
