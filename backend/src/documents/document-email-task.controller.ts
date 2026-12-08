import {BadRequestException, Body, CanActivate, Controller, ExecutionContext, HttpCode, Injectable, Post, ServiceUnavailableException, UnauthorizedException, UseGuards} from '@nestjs/common';
import {DocumentEmailTasks} from './document-email-tasks.service';
import {DocumentEmailQueue} from './document-email-queue.service';

@Injectable()
export class DocumentEmailTaskGuard implements CanActivate {
  constructor(private readonly tasks:DocumentEmailTasks) {}
  async canActivate(context:ExecutionContext):Promise<boolean> {
    if (!await this.tasks.verifyAuthorization(context.switchToHttp().getRequest().headers.authorization))
      throw new UnauthorizedException();
    return true;
  }
}

@Controller('internal/document-email')
@UseGuards(DocumentEmailTaskGuard)
export class DocumentEmailTaskController {
  constructor(private readonly queue:DocumentEmailQueue) {}
  @Post('task') @HttpCode(200)
  async run(@Body() body:unknown) {
    if (!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).length!==1 || Object.keys(body)[0]!=='id' ||
      !Number.isSafeInteger((body as any).id) || (body as any).id<1)
      throw new BadRequestException('Expected positive outbox id only');
    try {return await this.queue.processTask((body as any).id);}
    catch {throw new ServiceUnavailableException('Document email work remains recoverable');}
  }
}
