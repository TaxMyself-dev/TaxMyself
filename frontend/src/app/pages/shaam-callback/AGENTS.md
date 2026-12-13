## Purpose
Safe OAuth result page. The backend has already exchanged and stored the token; this page receives only success/error metadata.

## Key entities/files
- `shaam-callback.page.ts` — reads `connected=true` or safe error parameters. It never reads an authorization code or token.
- `shaam-callback.page.html` / `.scss` — loading / success / error states with retry and navigate-away actions.
- `shaam-callback.module.ts` — trivial routing module (no declarations array needed; page is standalone).

## Main flows
- Success: `connected=true` clears any historical localStorage values and shows
  success. A bounded, one-time `sessionStorage` origin distinguishes settings,
  Uniform File and document initiation. Uniform File shows a return to
  `/uniform-file`; settings shows only a return to
  `/settings?tab=permissions`; absent/unknown origins retain the legacy
  document/home actions. Never accept a free-form callback redirect URL.
- The document return action navigates directly to `/doc-create`; the route
  guards load and await authoritative billing/module access after the full-page
  OAuth round trip. Do not add a synchronous feature-access pre-check that can
  silently discard the first click while billing state is still loading.
  Its explicit "המשך להפקת המסמך" click carries transient navigation
  `info.resumeShaamDraft`, authorizing restoration of the exact editor saved
  before OAuth. Ordinary entry, refresh and persisted browser history do not
  carry this intent and cannot trigger recovery.
- Error/missing result: safe error state; no provider response body is exposed.
- Retry returns home, where a business-scoped authenticated flow can be started.

## Related topics
- Backend: shaam (OAuth token exchange endpoint).
- Frontend pages: doc-create and uniform-file (post-connect return targets).
- Frontend shared: none directly; uses shared `ButtonComponent` and `AccessHandlerService`/`AppFeature` from access-control.
