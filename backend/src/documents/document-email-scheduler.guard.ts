import { DocumentEmailTasks } from './document-email-tasks.service';
import { ExecutionContext, Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import {
  DocumentSchedulerGuard,
  DOCUMENT_SCHEDULER_IDENTITY,
  SchedulerIdentity,
} from '../document-ai/document-ai-scheduler.guard';

/** Same OIDC identity policy, with email activation independent of AI dispatch. */
@Injectable()
export class DocumentEmailSchedulerGuard extends DocumentSchedulerGuard {
  constructor(
    @Optional()
    @Inject(DOCUMENT_SCHEDULER_IDENTITY)
    identity?: SchedulerIdentity,
    @Optional() private readonly tasks?: DocumentEmailTasks,
  ) {
    super(identity);
  }
  protected dispatchEnabled(): boolean {
    return (
      process.env.DOCUMENT_EMAIL_QUEUE_ENABLED === 'true' &&
      process.env.DOCUMENT_EMAIL_QUEUE_RUNNER === 'scheduler'
    );
  }
  async canActivate(context:ExecutionContext):Promise<boolean> {
    if (this.tasks?.enabled()) {
      if (await this.tasks.verifyAuthorization(context.switchToHttp().getRequest().headers.authorization,true)) return true;
      throw new UnauthorizedException();
    }
    return super.canActivate(context);
  }
  onModuleInit() {
    if (this.dispatchEnabled()) this.configuration();
  }
}
