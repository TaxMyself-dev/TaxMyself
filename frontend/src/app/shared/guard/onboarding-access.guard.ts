import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { MyAgentService } from '../../components/my-agent/my-agent.service';

/** Same owner/AI/admin-or-demo rule as the global onboarding host. */
export const onboardingAccessGuard: CanActivateFn = () =>
  inject(MyAgentService).onboardingContext() ? true : inject(Router).createUrlTree(['/my-account']);
