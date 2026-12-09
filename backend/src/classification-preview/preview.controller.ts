import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AgentAiGuard } from '../agent-harness/agent-ai.guard';
import { AgentHarnessUser } from '../agent-harness/agent-harness.service';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { ClassificationPreviewService } from './preview.service';
const actor = (req: AuthenticatedRequest): AgentHarnessUser => ({
  firebaseId: req.user.firebaseId,
  actorFirebaseId: req.user.actorFirebaseId ?? req.user.firebaseId,
  businessNumber: null,
  delegationScopes: [],
  isDelegatedAccess: !!req.isDelegatedAccess,
  isAdminImpersonation: !!req.isAdminImpersonation,
});
@Controller('api/classification-preview')
@UseGuards(FirebaseAuthGuard, AgentAiGuard)
export class ClassificationPreviewController {
  constructor(private readonly preview: ClassificationPreviewService) {}
  @Get() read(
    @Req() req: AuthenticatedRequest,
    @Query('businessNumber') business: string,
  ) {
    return this.preview.read(actor(req), business);
  }
  @Post('activity-map') map(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    return this.preview.buildMap(actor(req), body);
  }
  @Post('batch') batch(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    return this.preview.batch(actor(req), body);
  }
  @Post('bulk') bulk(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.preview.bulk(actor(req), body);
  }
  @Post() decide(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.preview.decide(actor(req), body);
  }
}
