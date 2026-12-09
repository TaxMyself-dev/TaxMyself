import { DocumentAiTasks } from './document-ai-tasks.service';
import { Module } from '@nestjs/common';
import { DocumentAiStore } from './document-ai.store';
@Module({
  providers: [DocumentAiStore, DocumentAiTasks],
  exports: [DocumentAiStore, DocumentAiTasks],
})
export class DocumentAiModule {}
