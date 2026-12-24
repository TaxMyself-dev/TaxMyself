import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { FirebaseAuthGuard } from 'src/guards/firebase-auth.guard';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import {
  OnboardingDemoConnections,
  decodeDemoPayload,
} from './connection.service';
import { OnboardingDemoMail } from './mail.service';
import { waitingOnboardingFixture } from './registration.fixture';

@Controller('demo-data/onboarding')
@UseGuards(FirebaseAuthGuard)
export class OnboardingDemoController {
  constructor(
    private readonly connections: OnboardingDemoConnections,
    private readonly mail: OnboardingDemoMail,
  ) {}
  @Get('connections') list(@Req() request: AuthenticatedRequest) {
    return this.connections.list(request);
  }
  @Post('connections') start(
    @Req() request: AuthenticatedRequest,
    @Body() body: any,
  ) {
    return this.connections.start(request, body);
  }
  @Get('connections/:id') status(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.connections.status(request, id);
  }
  @Get('connections/:id/choices') choices(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.connections.withOwner(request, async (m, root) => {
      const row = await this.connections.attempt(m, root, id),
        payload = decodeDemoPayload(row);
      return payload.provider === 'bank'
        ? {
            synthetic: true,
            sources: waitingOnboardingFixture(root.fixture_key).sources,
          }
        : {
            synthetic: true,
            mailboxes: ['primary', 'additional'].map((key) => ({
              key,
              email: `${root.fixture_key}-${key}@${payload.provider}.example.invalid`,
            })),
          };
    });
  }
  @Post('connections/:id/outcome') outcome(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.connections.outcome(request, id, body);
  }
  @Post('connections/:id/complete-verification') complete(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.connections.completeVerification(
      request,
      id,
      body?.importFailure === true,
    );
  }
  @Post('connections/:id/collect') collectBank(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.connections.collectBank(request, id);
  }
  @Post('mailboxes/:id/collect') collect(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.mail.collect(request, id, body);
  }
  @Get('documents') documents(@Req() request: AuthenticatedRequest) {
    return this.mail.list(request);
  }
  @Post('documents/:id/match') match(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { externalId: string; generation: number },
  ) {
    return this.mail.match(request, id, body);
  }
  @Get('documents/:id/pdf') async pdf(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Res() response: Response,
  ) {
    const bytes = await this.mail.document(request, id);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader(
      'Content-Disposition',
      'inline; filename="synthetic-demo-only.pdf"',
    );
    response.send(bytes);
  }
}
