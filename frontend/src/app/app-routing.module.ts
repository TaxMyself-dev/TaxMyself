import { setupRoute } from './pages/agent-setup/setup.route';
import { SETTINGS_ROUTES } from './pages/settings/settings.routes';
import { NgModule } from '@angular/core';
import { PreloadAllModules, RouterModule, Routes } from '@angular/router';
// route guard
import { AuthGuard } from './shared/guard/auth.guard';
import { BillingGuard } from './shared/guard/billing.guard';
import { ViewOnlyBlockDocGuard } from './shared/guard/view-only-block-doc.guard';
import { ModuleAccessGuard } from './shared/guard/module-access.guard';
import { StartupRedirectGuard } from './shared/guard/startup-redirect.guard';
import { LoginPageGuard } from './shared/guard/login-page.guard';
import { OfflineNavigationGuard } from './shared/guard/offline-navigation.guard';
import { ReferralConsentGuard } from './shared/guard/referral-consent.guard';
import { legacyOnboardingAccessGuard } from './shared/guard/onboarding-access.guard';
import { AdminRouteGuard } from './shared/guard/admin-route.guard';
import { AccountantRouteGuard } from './shared/guard/accountant-route.guard';
import { AppRoute } from './shared/access-control';
import { DEV_AGENT_PATH, devAgentRouteEnabled } from './pages/dev-agent/dev-agent.route';

/**
 * In-app routes that require connectivity for deliberate navigation while a
 * session is already open. Wrapped by {@link OfflineNavigationGuard} via the
 * parent `canActivateChild` so offline attempts never reach billing/module
 * guards or briefly activate the target page.
 */
const appRoutes: Routes = [
  {path:'ai',canActivate:[AuthGuard,BillingGuard,ModuleAccessGuard],data:{appRoute:AppRoute.AI},loadComponent:()=>import('./pages/ai/ai.page').then(m=>m.AiPage)},
  {path:'agent/chat',canActivate:[AuthGuard,BillingGuard,ModuleAccessGuard],data:{appRoute:AppRoute.AI},loadComponent:()=>import('./pages/dev-agent/dev-agent.page').then(m=>m.DevAgentPage)},
  {path:'agent/onboarding',canActivate:[AuthGuard,BillingGuard,ModuleAccessGuard,legacyOnboardingAccessGuard],data:{appRoute:AppRoute.AI},loadComponent:()=>import('./pages/agent-onboarding/onboarding.page').then(m=>m.OnboardingPage)},
  {path:'agent/classification-preview',canActivate:[AuthGuard,BillingGuard,ModuleAccessGuard],data:{appRoute:AppRoute.AI},loadComponent:()=>import('./pages/classification-preview/classification-preview.page').then(m=>m.ClassificationPreviewPage)},
  setupRoute,
  {path:'agent/demo-connection/:id',canActivate:[AuthGuard,BillingGuard,ModuleAccessGuard],data:{appRoute:AppRoute.AI},loadComponent:()=>import('./pages/onboarding-demo-provider/onboarding-demo-page.component').then(m=>m.OnboardingDemoPageComponent)},
  {path:'agent/automation',canActivate:[AuthGuard,BillingGuard,ModuleAccessGuard],data:{appRoute:AppRoute.AI},loadComponent:()=>import('./pages/ai/ai-automation.page').then(m=>m.AiAutomationPage)},
  {path:'dev/agent/onboarding',redirectTo:'agent/onboarding',pathMatch:'full'},
  // The AI agent's test page (backend/agent), only where the environment
  // turns it on (local development and dev-cloud); never in production builds.
  // The ordinary AI module always uses /agent/chat, including production.
  ...(devAgentRouteEnabled()
    ? [{
        path: DEV_AGENT_PATH,
        canActivate: [AuthGuard, BillingGuard, ModuleAccessGuard],
        data: { appRoute: AppRoute.AI },
        loadComponent: () => import('./pages/dev-agent/dev-agent.page').then(m => m.DevAgentPage),
      }]
    : []),
  {
    path: 'billing/open-banking/manage',
    canActivate: [AuthGuard],
    loadComponent: () => import('./components/open-banking-management/open-banking-management.page').then(m => m.OpenBankingManagementPage),
  },
  {
    path: 'billing/open-banking',
    canActivate: [AuthGuard],
    loadComponent: () => import('./pages/billing/open-banking/open-banking.page').then(m => m.OpenBankingPage),
  },
  {
    path: 'reports',
    loadChildren: () => import('./pages/reports/reports.module').then(m => m.ReportsPageModule),
    canActivate: [AuthGuard, BillingGuard]
  },
  {
    path: 'my-storage',
    loadChildren: () => import('./pages/my-storage/my-storage.module').then(m => m.MyStoragePageModule),
    canActivate: [AuthGuard, BillingGuard]
  },
  {
    path: 'book-keeping',
    loadChildren: () => import('./pages/book-keeping/book-keeping.module').then(m => m.BookKeepingPageModule),
    canActivate: [AuthGuard, BillingGuard]
  },
  {
    path: 'my-account',
    loadComponent: () => import('./pages/my-account/my-account.page').then(m => m.MyAccountPage),
    canActivate: [AuthGuard, BillingGuard]
  },
  ...SETTINGS_ROUTES,
  {
    path: 'transactions',
    canActivate: [AuthGuard, BillingGuard, ModuleAccessGuard],
    data: { appRoute: AppRoute.TRANSACTIONS },
    loadChildren: () => import('./pages/transactions/transactions.module').then(m => m.TransactionsPageModule),
  },
  {
    path: 'vat-report',
    loadChildren: () => import('./pages/vat-report-journal/vat-report-journal.module').then( m => m.VatReportJournalPageModule),
    canActivate: [AuthGuard, BillingGuard, ModuleAccessGuard],
    data: { appRoute: AppRoute.VAT_REPORT },
  },
  {
    path: 'annual-report',
    loadChildren: () => import('./pages/annual-report/annual-report.module').then(m => m.AnnualReportPageModule),
    canActivate: [AuthGuard, BillingGuard]
  },
  {
    path: 'advance-income-tax-report',
    loadChildren: () => import('./pages/advance-income-tax-report/advance-income-tax-report.module').then(m => m.AdvanceIncomeTaxReportPageModule),
    canActivate: [AuthGuard, BillingGuard, ModuleAccessGuard],
    data: { appRoute: AppRoute.ADVANCE_INCOME_TAX_REPORT },
  },
  {
    path: 'uniform-file',
    loadChildren: () => import('./pages/uniform-file/uniform-file.module').then(m => m.UnifromFilePageModule),
    canActivate: [AuthGuard, BillingGuard, ModuleAccessGuard],
    data: { appRoute: AppRoute.UNIFORM_FILE },
  },
  {
    path: 'pnl-report',
    loadChildren: () => import('./pages/pnl-report-journal/pnl-report-journal.module').then( m => m.PnLReportJournalPageModule),
    canActivate: [AuthGuard, BillingGuard, ModuleAccessGuard],
    data: { appRoute: AppRoute.PNL_REPORT },
  },
  {
    path: 'ledger-report',
    loadChildren: () => import('./pages/ledger-report/ledger-report.module').then( m => m.LedgerReportPageModule),
    canActivate: [AuthGuard, BillingGuard]
  },
  {
    path: 'report-review',
    loadChildren: () => import('./pages/report-review/report-review.module').then(m => m.ReportReviewPageModule),
    canActivate: [AuthGuard, BillingGuard]
  },
  {
    path: 'depreciation-report',
    loadChildren: () => import('./pages/depreciation-report/depreciation-report.module').then(m => m.DepreciationReportPageModule),
    canActivate: [AuthGuard, BillingGuard]
  },
  {
    path: 'flow-report',
    loadChildren: () => import('./pages/flow-report/flow-report.module').then(m => m.FlowReportPageModule)
  },
  {
    path: 'admin-panel/webinar/2026',
    loadComponent: () => import('./pages/admin-panel/webinar.page').then(m => m.WebinarPage),
    canActivate: [AuthGuard, AdminRouteGuard],
  },
  {
    path: 'admin-panel',
    loadComponent: () => import('./pages/admin-panel/admin-panel.page').then(m => m.AdminPanelPage),
    canActivate: [AuthGuard, AdminRouteGuard],
  },
  {
    path: 'client-panel',
    loadChildren: () => import('./pages/clients-panel/clients-panel.module').then(m => m.ClientPanelPageModule),
    canActivate: [AuthGuard, AccountantRouteGuard],
  },
  {
    path: 'doc-create',
    loadChildren: () => import('./pages/doc-create/doc-create.module').then(m => m.DocCreatePageModule),
    canActivate: [AuthGuard, BillingGuard, ModuleAccessGuard, ViewOnlyBlockDocGuard],
    data: { appRoute: AppRoute.DOC_CREATE },
  },
  {
    path: 'add-expense',
    loadComponent: () => import('./pages/add-expense/add-expense.component').then(m => m.AddExpenseComponent)
  },
  {
    path: 'flow-analysis',
    canActivate: [AuthGuard, BillingGuard, ModuleAccessGuard],
    data: { appRoute: AppRoute.FLOW_ANALYSIS },
    loadComponent: () => import('./pages/flow-analysis/flow-analysis.component').then(m => m.FlowAnalysisComponent),
  },
  {
    path: 'billing',
    canActivate: [AuthGuard],
    children: [
      { path: '', redirectTo: 'plans', pathMatch: 'full' },
      {
        path: 'recovery',
        loadComponent: () => import('./pages/billing/billing-recovery.page').then(m => m.BillingRecoveryPage),
      },
      {
        path: 'payment-attempts',
        loadComponent: () => import('./pages/billing/owner-payment-attempts.component').then(m => m.OwnerPaymentAttemptsComponent),
      },
      {
        path: 'payment-status',
        loadComponent: () => import('./pages/billing/billing-payment-status.page').then(m => m.BillingPaymentStatusPage),
      },
      {
        path: 'plans',
        loadComponent: () => import('./pages/billing/billing-plans.page').then(m => m.BillingPlansPage),
      },
    ],
  },
];

const routes: Routes = [
  {
    // Cold-start gate: waits for Firebase auth, then UrlTree → restored route
    // (online + authenticated) or /login. Replaces the unconditional redirect
    // that caused the login-page flash.
    path: '',
    pathMatch: 'full',
    canActivate: [StartupRedirectGuard],
    children: [],
  },
  {
    path: 'register',
    loadComponent: () => import('./pages/register/register.page').then(m => m.RegisterPage)
  },
  {
    // Existing-user consent for an accountant referral link. Requires an
    // authenticated session — ReferralConsentGuard redirects to /login
    // (preserving ?ref=) first when needed, per the locked decision that
    // login happens before consent, never inline on /register.
    path: 'referral-consent/:code',
    canActivate: [ReferralConsentGuard],
    loadComponent: () => import('./pages/referral-consent/referral-consent.page').then(m => m.ReferralConsentPage)
  },
  {
    // Waits for auth initialization before the login page is even created, so
    // a restored session never flashes the login screen on its way into the app.
    path: 'login',
    canActivate: [LoginPageGuard],
    loadChildren: () => import('./pages/login/login.module').then(m => m.LoginPageModule)
  },
  {
    // Firebase-only enrollment surface. It deliberately does not call the
    // protected backend until the user signs in again with both factors.
    path: 'mfa/setup',
    loadComponent: () => import('./pages/mfa-setup/mfa-setup.page').then(m => m.MfaSetupPage),
  },
  {
    path: 'shaam/callback',
    loadChildren: () => import('./pages/shaam-callback/shaam-callback.module').then(m => m.ShaamCallbackPageModule)
  },
  {
    // In-app shell: one offline gate for all deliberate in-session navigations.
    path: '',
    // AuthGuard at the shell also closes legacy routes that omitted their own
    // authentication declaration, and becomes the global MFA entry gate when
    // environment.requireMfa is enabled.
    canActivateChild: [OfflineNavigationGuard, AuthGuard],
    children: appRoutes,
  },
];

@NgModule({
  imports: [
    RouterModule.forRoot(routes, { preloadingStrategy: PreloadAllModules })
  ],
  exports: [RouterModule]
})
export class AppRoutingModule { }
