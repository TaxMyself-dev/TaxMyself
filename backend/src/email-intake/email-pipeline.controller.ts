import { Body, Controller, Get, Post, Param, ParseIntPipe, Query, Req, UseGuards, ForbiddenException } from '@nestjs/common';
import { AdminGuard } from '../guards/admin.guard';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { EmailPipelineService } from './email-pipeline.service';

@Controller('integrations')
@UseGuards(FirebaseAuthGuard, AdminGuard)
export class EmailPipelineController {
  constructor(readonly pipeline: EmailPipelineService) {}
  private owner(request: any): string {
    const user = request.user;
    if (!user?.firebaseId || (user.actorFirebaseId && user.actorFirebaseId !== user.firebaseId) || request.isDelegatedAccess || request.isAdminImpersonation)
      throw new ForbiddenException('Mailbox access is owner-only');
    return user.firebaseId;
  }
  @Get('email-pipeline/capabilities')
  async capabilities(@Req() request: any) { this.owner(request); return { available: await this.pipeline.store.available() }; }
  @Post('email/:integrationId/pipeline')
  start(@Req() request: any, @Param('integrationId', ParseIntPipe) id: number, @Body() body: any) { return this.pipeline.start(this.owner(request), id, body); }
  @Get('email/:integrationId/pipeline-runs')
  async list(@Req() request: any, @Param('integrationId', ParseIntPipe) id: number) {
    const owner = this.owner(request);
    await this.pipeline.store.requireAvailable();
    await this.pipeline.integrations.findOwnedByIdOrThrow(id, owner);
    return this.pipeline.store.query("SELECT id,state,stage_index stageIndex,started_at startedAt FROM email_pipeline_runs WHERE owner=? AND integration_id=? ORDER BY (state<>'RESET') DESC,started_at DESC LIMIT 10", [owner, id]);
  }
  @Get('email-pipeline/:runId')
  async report(@Req() request: any, @Param('runId') id: string, @Query('after') after?: string) {
    await this.pipeline.store.requireAvailable();
    return this.pipeline.store.report(id, this.owner(request), after === undefined ? undefined : Number(after));
  }
  @Get('email/:integrationId/pipeline-comparisons')
  async comparisons(@Req() request: any, @Param('integrationId', ParseIntPipe) id: number) {
    const owner=this.owner(request); await this.pipeline.store.requireAvailable();
    await this.pipeline.integrations.findOwnedByIdOrThrow(id,owner);
    return this.pipeline.store.comparisons(owner,id);
  }
  @Post('email-pipeline/:runId/reset')
  reset(@Req() request: any, @Param('runId') id: string, @Body() body: any) {return this.pipeline.reset(this.owner(request),id,body);}
  @Post('email-pipeline/:runId/continue')
  async resume(@Req() request: any, @Param('runId') id: string, @Body() body: any) {
    await this.pipeline.store.requireAvailable(); return this.pipeline.resume(this.owner(request), id, body);
  }
  @Post('email-pipeline/:runId/cancel')
  async cancel(@Req() request: any, @Param('runId') id: string) {
    await this.pipeline.store.requireAvailable(); return this.pipeline.cancel(this.owner(request), id);
  }
}
