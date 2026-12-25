import { assertSelf } from '../auto-classification/auto-classification.policy';
import { AgentDomainService } from '../agent-harness/agent-domain.service';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsInt,
  IsDefined,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { AgentHarnessUser } from '../agent-harness/agent-harness.service';
import { OnboardingService } from './onboarding.service';
class VersionDto {
  @IsInt() person: number;
  @IsInt() business: number;
}
class ScopeDto {
  @IsString() @MaxLength(100) businessNumber: string;
}
class ForgetDto extends ScopeDto {
  @IsUUID() factId: string;
  @ValidateNested() @Type(() => VersionDto) version: VersionDto;
}
class SummaryDto extends ScopeDto {
  @IsString() @MaxLength(12000) summary: string;
  @IsDefined() @ValidateNested() @Type(() => VersionDto) version: VersionDto;
}
function identity(req: AuthenticatedRequest): AgentHarnessUser {
  return {
    actorFirebaseId: req.user.actorFirebaseId ?? req.user.firebaseId,
    firebaseId: req.user.firebaseId,
    businessNumber: null,
    delegationScopes: req.user.delegationScopes ?? [],
    isDelegatedAccess: req.isDelegatedAccess === true,
    isAdminImpersonation: req.isAdminImpersonation === true,
  };
}
@Injectable()
export class SetupOwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    assertSelf(identity(context.switchToHttp().getRequest<AuthenticatedRequest>()));
    return true;
  }
}
@Injectable()
export class OnboardingAiGuard implements CanActivate {
  constructor(private readonly domain: AgentDomainService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.domain.assertOnboardingAccess(
      identity(context.switchToHttp().getRequest<AuthenticatedRequest>()),
    );
    return true;
  }
}
@Controller('api/agent-profile')
@UseGuards(FirebaseAuthGuard, OnboardingAiGuard)
export class OnboardingController {
  constructor(private readonly service: OnboardingService) {}
  @Post('summary') saveSummary(
    @Req() req: AuthenticatedRequest,
    @Body() body: SummaryDto,
  ) {
    return this.service.saveSummary(identity(req), body);
  }
  @Get('businesses') businesses(@Req() req: AuthenticatedRequest) {
    return this.service.businesses(identity(req));
  }
  @Get() read(
    @Req() req: AuthenticatedRequest,
    @Query('businessNumber') business?: string,
  ) {
    return this.service.read(identity(req), business);
  }
  @Post('defer') defer(
    @Req() req: AuthenticatedRequest,
    @Body() body: ScopeDto,
  ) {
    return this.service.defer(identity(req), body.businessNumber);
  }
  @Post('forget') forget(
    @Req() req: AuthenticatedRequest,
    @Body() body: ForgetDto,
  ) {
    return this.service.forget(
      identity(req),
      body.businessNumber,
      body.factId,
      body.version,
    );
  }
}
