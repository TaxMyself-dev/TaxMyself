import { Controller, HttpCode, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { DocumentEmailSchedulerGuard } from './document-email-scheduler.guard';
import { DocumentEmailQueue } from './document-email-queue.service';

@Controller('internal/document-email')
@UseGuards(DocumentEmailSchedulerGuard)
export class DocumentEmailSchedulerController {
  constructor(private readonly queue: DocumentEmailQueue) {}
  @Post('round')
  @HttpCode(200)
  async round() {
    const result=await this.queue.round();
    if ('failed' in result && (result.failed || result.capped)) throw new ServiceUnavailableException('Document email recovery incomplete');
    return result;
  }
  @Post('repair') @HttpCode(200)
  async repair() {
    const result=await this.queue.recoverTasks();
    if(result.failed || result.capped) throw new ServiceUnavailableException('Document email recovery incomplete');
    return result;
  }
}
