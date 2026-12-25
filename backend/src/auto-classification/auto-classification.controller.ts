import { FeezbackService } from '../feezback/feezback.service';
import { DocumentsService } from '../documents/documents.service';
import type { Change, Submission } from './continuation';
import { AgentAiGuard } from '../agent-harness/agent-ai.guard';
import { OnboardingAiGuard } from '../agent-onboarding/onboarding.controller';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Optional,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsString, MaxLength } from 'class-validator';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import {
  AutoClassificationService,
  autoIdentity,
} from './auto-classification.service';
import { assertSelf } from './auto-classification.policy';
import { CLASSIFICATION_MILESTONES, CLASSIFICATION_RUN_ID, emitClassification } from './classification-telemetry';
class ConsentDto {
  @IsBoolean() enabled: boolean;
}
class ReplyDto {
  @IsString() @MaxLength(2000) answer: string;
}
function identity(req: AuthenticatedRequest) {
  return {
    ...autoIdentity(req.user.firebaseId),
    actorFirebaseId: req.user.actorFirebaseId ?? req.user.firebaseId,
    isDelegatedAccess: req.isDelegatedAccess === true,
    isAdminImpersonation: req.isAdminImpersonation === true,
  };
}
@Controller('api/agent-automation')
@UseGuards(FirebaseAuthGuard, AgentAiGuard)
export class AutoClassificationController {
  constructor(
    private readonly service: AutoClassificationService,
    private readonly banking: FeezbackService,
    @Optional() private readonly documents?: DocumentsService,
  ) {}
  @Get() status(@Req() r: AuthenticatedRequest) {
    return this.service.status(identity(r));
  }
  @UseGuards(OnboardingAiGuard)
  @Get('continuation')
  continuation(@Req() r: AuthenticatedRequest, @Query('business') business: string, @Query('details') details: string) {
    return this.service.continuation(identity(r), business, details === '1');
  }
  @UseGuards(OnboardingAiGuard)
  @Post('continuation/draft')
  draft(@Req() r: AuthenticatedRequest, @Query('business') business: string, @Body() body: Change) {
    return this.service.changeContinuation(identity(r), business, 'draft', body);
  }
  @UseGuards(OnboardingAiGuard)
  @Post('continuation/submit')
  submit(@Req() r: AuthenticatedRequest, @Query('business') business: string, @Body() body: Submission) {
    return this.service.changeContinuation(identity(r), business, 'submit', body);
  }
  @UseGuards(OnboardingAiGuard)
  @Post('continuation/retry')
  retry(@Req() r: AuthenticatedRequest, @Query('business') business: string) {
    return this.service.changeContinuation(identity(r), business, 'retry');
  }
  @UseGuards(OnboardingAiGuard)
  @Post('onboarding/authorize') async authorizeOnboarding(
    @Req() r: AuthenticatedRequest,
    @Body() body: { businessNumber: string; findDocuments?: boolean },
  ) {
    const owner = identity(r);
    const result = await this.service.authorizeOnboarding(owner, body.businessNumber);
    if (body.findDocuments === true) {
      await this.documents?.findPendingDocumentsForOnboarding(owner.firebaseId, body.businessNumber);
    }
    return result;
  }
  @UseGuards(OnboardingAiGuard)
  @Get('onboarding/bank-readiness')
  onboardingBankReadiness(@Req() r: AuthenticatedRequest) {
    return this.service.onboardingBankReadiness(identity(r));
  }

  @UseGuards(OnboardingAiGuard)
  @Post('onboarding/bank-retry')
  async retryOnboardingBank(@Req() r: AuthenticatedRequest) {
    const user = identity(r);
    // Same owner, access and connection checks as polling. Never take a target from the body.
    const { status } = await this.service.onboardingBankReadiness(user);
    if (status !== 'failed' && status !== 'empty') return { status };
    await this.banking.retryOnboardingTransactions(user.firebaseId);
    return this.service.onboardingBankReadiness(user);
  }

  @UseGuards(OnboardingAiGuard)
  @Post('onboarding/start') startOnboarding(
    @Req() r: AuthenticatedRequest,
    @Body() body: { businessNumber: string; classificationRunId?: string },
  ) {
    return this.service.startOnboarding(
      identity(r), body?.businessNumber, body?.classificationRunId, r.res?.locals.classificationRequestId,
    );
  }
  @UseGuards(OnboardingAiGuard)
  @Post('onboarding/timing') onboardingTiming(
    @Req() r: AuthenticatedRequest,
    @Body() body: { runId?: unknown; milestone?: unknown; elapsedMs?: unknown; baselineKnown?: unknown },
  ) {
    assertSelf(identity(r));
    const { runId, milestone, elapsedMs, baselineKnown } = body ?? {};
    if (typeof runId !== 'string' || !CLASSIFICATION_RUN_ID.test(runId) ||
        !CLASSIFICATION_MILESTONES.some(allowed => allowed === milestone) ||
        typeof elapsedMs !== 'number' || !Number.isSafeInteger(elapsedMs) ||
        elapsedMs < 0 || elapsedMs > 3_600_000 || typeof baselineKnown !== 'boolean')
      throw new BadRequestException('Invalid classification timing');
    emitClassification({ event: 'browser', runId, milestone, elapsedMs, baselineKnown });
    return { recorded: true };
  }
  @UseGuards(OnboardingAiGuard)
  @Get('onboarding/result') onboardingResult(
    @Req() r: AuthenticatedRequest,
    @Query('businessNumber') business: string,
  ) {
    return this.service.onboardingResult(identity(r), business);
  }
  @UseGuards(OnboardingAiGuard)
  @Post('onboarding/reset-demo') resetDemo(@Req() r: AuthenticatedRequest, @Body() body: {businessNumber: string}) {
    return this.service.resetOnboardingDemo(identity(r), body.businessNumber);
  }
  @Post('consent') consent(
    @Req() r: AuthenticatedRequest,
    @Body() body: ConsentDto,
  ) {
    return this.service.consent(identity(r), body.enabled);
  }
  @Post('dismiss') dismiss(@Req() r: AuthenticatedRequest) {
    return this.service.dismiss(identity(r));
  }
  @Post('start') start(@Req() r: AuthenticatedRequest) {
    return this.service.start(identity(r));
  }
  @Get('notifications') inbox(
    @Req() r: AuthenticatedRequest,
    @Query('before') before?: string,
    @Query('unreadOnly') unreadOnly?: string,
  ) {
    return this.service.inbox(identity(r), before, unreadOnly === 'true');
  }
  @Get('notifications/:id') notice(
    @Req() r: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.service.notice(identity(r), id);
  }
  @Post('notifications/:id/read') read(
    @Req() r: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.service.read(identity(r), id);
  }
  @Post('notifications/:id/reply') reply(
    @Req() r: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() b: ReplyDto,
  ) {
    return this.service.reply(identity(r), id, b.answer);
  }
}
