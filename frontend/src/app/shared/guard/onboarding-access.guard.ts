import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { MyAgentService } from '../../components/my-agent/my-agent.service';

/** The setup flow is available to the signed-in account owner. */
export const onboardingAccessGuard: CanActivateFn = () =>
  inject(MyAgentService).setupOwnerContext() ? true : inject(Router).createUrlTree(['/my-account']);

export const legacyOnboardingAccessGuard: CanActivateFn = () =>
  inject(MyAgentService).onboardingContext() ? true : inject(Router).createUrlTree(['/my-account']);
