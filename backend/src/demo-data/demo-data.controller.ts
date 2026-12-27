import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { FirebaseAuthGuard } from 'src/guards/firebase-auth.guard';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import { UsersService } from 'src/users/users.service';
import {
  DemoDataService,
  DemoBillingQaScenarioResult,
  DemoProfileListItem,
  DemoResetResult,
  DemoScenarioResult,
  DemoSeedResult,
  BillingQaScenarioState,
} from './demo-data.service';

@Controller('demo-data')
@UseGuards(FirebaseAuthGuard)
export class DemoDataController {
  constructor(
    private readonly service: DemoDataService,
    private readonly usersService: UsersService,
  ) {}

  @Get('profiles')
  async listProfiles(
    @Req() request: AuthenticatedRequest,
  ): Promise<DemoProfileListItem[]> {
    await this.assertAdmin(request);
    return this.service.listProfiles();
  }

  @Post('profiles/:id/seed')
  @HttpCode(HttpStatus.OK)
  async seed(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<DemoSeedResult> {
    if (id === 'onboarding-exempt' || id === 'onboarding-licensed') await this.assertDemoOwnerAdmin(request);
    else await this.assertAdmin(request);
    return this.service.seedProfile(id);
  }

  @Post('profiles/:id/onboarding-login')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async onboardingLogin(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    await this.assertDemoOwnerAdmin(request);
    return this.service.createOnboardingOwnerLogin(id);
  }

  @Post('profiles/:id/reset')
  @HttpCode(HttpStatus.OK)
  async reset(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<DemoResetResult> {
    if (id === 'onboarding-exempt' || id === 'onboarding-licensed') await this.assertDemoOwnerAdmin(request);
    else await this.assertAdmin(request);
    return this.service.resetProfile(id);
  }

  /**
   * Admin-only: put a demo profile into the pre-Direct-card-fix state, where
   * the card feed was still imported and every scenario purchase shows up
   * twice. Seeds the demo user first if they don't exist yet. Rebuilds the
   * user's transaction cache — see DemoDataService.applyLegacyDuplicateState.
   *
   * 404s for any profile that doesn't declare a `legacyDuplicateScenario`.
   */
  @Post('profiles/:id/legacy-duplicate-state')
  @HttpCode(HttpStatus.OK)
  async legacyDuplicateState(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<DemoScenarioResult> {
    await this.assertAdmin(request);
    return this.service.applyLegacyDuplicateState(id);
  }

  /**
   * Admin-only: apply the Direct-card behaviour to a demo profile (card
   * flagged Direct + `skipped_direct`) and re-sync its cache from the bank
   * feed alone, which is what makes the duplicates disappear.
   *
   * 404s for any profile that doesn't declare a `legacyDuplicateScenario`.
   */
  @Post('profiles/:id/apply-direct-card-fix')
  @HttpCode(HttpStatus.OK)
  async applyDirectCardFix(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<DemoScenarioResult> {
    await this.assertAdmin(request);
    return this.service.applyDirectCardFix(id);
  }

  /** Admin-only, provider-free switch for the dedicated billing QA profile. */
  @Post('profiles/:id/billing-scenario/:state')
  @HttpCode(HttpStatus.OK)
  async billingScenario(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('state') state: BillingQaScenarioState,
  ): Promise<DemoBillingQaScenarioResult> {
    await this.assertAdmin(request);
    return this.service.applyBillingQaScenario(id, state);
  }

  // Older clients may still show the retired dashboard button.
  @Post('test-reset')
  async testReset(@Req() _request: AuthenticatedRequest): Promise<never> {
    throw new ForbiddenException('איפוס נתוני דמו זמין רק מפאנל הניהול');
  }

  private async assertDemoOwnerAdmin(request: AuthenticatedRequest): Promise<void> {
    if (!request.user?.actorFirebaseId || request.user.actorFirebaseId !== request.user.firebaseId ||
        request.isDelegatedAccess || request.isAdminImpersonation) {
      throw new ForbiddenException('פעולה זמינה למנהל המחובר לחשבונו');
    }
    await this.assertAdmin(request);
  }

  private async assertAdmin(request: AuthenticatedRequest): Promise<void> {
    const firebaseId = request.user?.actorFirebaseId ?? request.user?.firebaseId;
    if (!firebaseId) throw new ForbiddenException('לא אותחל משתמש');
    const isAdmin = await this.usersService.isAdmin(firebaseId);
    if (!isAdmin) throw new ForbiddenException('גישה מותרת רק למנהל');
  }
}
