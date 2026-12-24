import { inject } from '@angular/core';
import { Route } from '@angular/router';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { GenericService } from '../../services/generic.service';
import { AppRoute } from '../../shared/access-control';
import { AuthGuard } from '../../shared/guard/auth.guard';
import { BillingGuard } from '../../shared/guard/billing.guard';
import { ModuleAccessGuard } from '../../shared/guard/module-access.guard';
import { onboardingAccessGuard } from '../../shared/guard/onboarding-access.guard';
import { isWebinarOwner } from '../onboarding-demo-provider/onboarding-demo-connector.service';

// Guards on the same route subscribe concurrently. On a new admin-launched
// tab the owner profile and AI entitlement only exist after the parent guards.
export const setupRoute: Route = {
  path: 'agent/setup',
  canActivate: [AuthGuard, BillingGuard, ModuleAccessGuard],
  data: { appRoute: AppRoute.AI },
  children: [{
    path: '',
    canActivate: [onboardingAccessGuard],
    resolve: {
      businesses: async () => {
        if (!isWebinarOwner(inject(MyAgentService).onboardingContext())) return;
        // The shell's initial business request skips tabs without a cached profile.
        const generic = inject(GenericService);
        if (!generic.businesses().length) await generic.loadBusinessesFromServer();
      },
    },
    loadComponent: () => import('./setup-entry.component').then(m => m.SetupEntryComponent),
  }],
};
