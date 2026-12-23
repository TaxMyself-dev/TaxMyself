import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { AuthGuard } from '../../shared/guard/auth.guard';
import { BillingGuard } from '../../shared/guard/billing.guard';

import { AuthService } from '../../services/auth.service';
import { ownerSetupMailReturn } from '../../services/owner-setup-return';

export const resumeSetupAfterMail: CanActivateFn = route => {
  const googleIntegration = route.queryParamMap.get('googleIntegration');
  const outlookIntegration = route.queryParamMap.get('outlookIntegration');
  if (!googleIntegration && !outlookIntegration) return true;

  const auth = inject(AuthService);
  if (auth.isViewingAsClient() || !ownerSetupMailReturn(auth.getCurrentAuthUser()?.uid)) return true;
  return inject(Router).createUrlTree(['/agent/setup'], {
    queryParams: { googleIntegration, outlookIntegration, reason: route.queryParamMap.get('reason') },
  });
};

export const SETTINGS_ROUTES: Routes = [
  {
    path: 'settings',
    loadComponent: () => import('../settings-new/settings-new.page').then(m => m.SettingsNewPage),
    canActivate: [AuthGuard, BillingGuard, resumeSetupAfterMail],
  },
  {
    path: 'settings-new',
    pathMatch: 'full',
    redirectTo: ({ queryParams, fragment }) => inject(Router).createUrlTree(['/settings'], { queryParams, fragment }),
  },
];
