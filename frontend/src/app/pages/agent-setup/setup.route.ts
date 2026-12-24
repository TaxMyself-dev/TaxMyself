import { inject } from '@angular/core';
import { Route } from '@angular/router';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { GenericService } from '../../services/generic.service';
import { AuthGuard } from '../../shared/guard/auth.guard';
import { BillingGuard } from '../../shared/guard/billing.guard';
import { onboardingAccessGuard } from '../../shared/guard/onboarding-access.guard';
import { isWebinarOwner } from '../onboarding-demo-provider/onboarding-demo-connector.service';

// Resolve the signed-in owner and billing state before evaluating the child
// guard and the webinar's business resolver on a cold tab.
export const setupRoute: Route = {
  path: 'agent/setup',
  canActivate: [AuthGuard, BillingGuard],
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
