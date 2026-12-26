## Purpose

The banking notice links תנאי השימוש to /assets/legal/open-banking-terms-v1.html in a separate tab without accepting consent. The existing enrollment route receives explicit current-owner acceptance through transient Router info. Elazar approved the revised publication wording; backend activation requires the separately approved/applied acceptance SQL described in docs/features/open-banking-terms.md.
Admin-panel tab with operational tooling for Feezback open-banking consent/diagnostics and a dev-only sync-scenario simulator.

## Key entities/files
- `trans-management.component.ts` — selector `app-trans-management`. Uses `FeezbackService` (`createConsentLink`, `getUserAccounts`) and `SyncStatusService` (dev-only `simulateScenario`/`resetSim`). `showSimPanel` is gated by `environment.enableDevTools`.
- `trans-management.component.html` — Feezback consent dialog, accounts fetch button, and (non-prod) simulator buttons.

## Main flows
- Connect to open banking: show a consent-confirmation dialog, then create a consent link and redirect (`window.location.assign`).
- Fetch the current admin's own accounts as a diagnostic check.
- Dev-only: simulate a sync scenario (`success`/`allFailed`/`partialSync`/`partialConsent`) then navigate to `/my-account` with query params to observe it; reset the simulation.

## Related topics
- Backend: feezback (open-banking consent/accounts), transactions (sync simulator)
- Frontend pages: admin-panel (embeds `<app-trans-management>`), my-account (navigation target of the dev simulator)

Consent confirmation routes to /billing/open-banking so enrollment checks and optional spouse identity selection cannot be bypassed by this entry point.
