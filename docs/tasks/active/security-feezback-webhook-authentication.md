# Feezback webhook authentication

## Temporary compatibility pending provider credentials — 2026-12-25

Elazar requested that missing configuration stop blocking delivery.
On both POST routes, an absent, empty or whitespace-only server secret allows
unverified processing or forwarding in every environment. A static warning
records the missing authentication. Anyone who can reach an unconfigured
route can submit events. Acknowledgement does not prove the sender's identity.

When Feezback can supply the header, configure the matching secret on each
receiver and router and restart the affected processes. Each configured
endpoint already rejects missing or incorrect headers before side effects.
After verifying end-to-end delivery, restore the commented 503 guard and
Nest import, remove the temporary warning and return, and restore the tests
for missing server configuration. Keep the configured 401 checks throughout.

## Original security delivery (historical)


- Status: `PUSHED` — source delivered; no production deployment.
- Task manager: security review chat
- Worktree: `C:/Users/harel/.codex/worktrees/security-launch-boundaries/taxmyself-dev`
- Branch: `codex/security-launch-integration` (original implementation branch retained).
- Base commit: `3e9e5732b`
- Authorization: Elazar approved local blocking and safe error recording;
  email/WhatsApp alerts are a separate follow-up. No live changes authorized.

## Acceptance criteria

- Both POST ingress routes (`/feezback/webhook`, `/feezback/webhook-router`)
  authenticate before acknowledgement, processing or forwarding.
- Missing/blank server authentication configuration blocks with generic HTTP
  503 and a configuration-error log. Invalid/missing caller credentials block
  with generic HTTP 401 and an authentication-failure log.
- Rejection logs contain no header values, request body, bank data or secrets.
- Valid credentials preserve existing asynchronous processing/forwarding.
- No schema, accounting logic, provider configuration, credentials or production
  changes. No external calls or environment-file reads.

## Verification plan selected before implementation

Backend controller/helper boundary tier: focused tests for the shared validator
and actual HTTP ingress on both controllers with mocked processing/forwarding.
Cover missing/blank configuration, missing/wrong/multiple credentials, no side
effects on denial, generic error responses, safe logging and accepted requests.
Constructor dependencies and module registries are unchanged; existing consumers
were searched. The onboarding-controller test and user-activity HTTP fixture do
not call either changed route and need no fixture changes.

All test/build execution is deferred at Elazar's request until the combined
critical-fix verification pass. Source/diff review is not a passing test result.

Prepared suites (run from `backend`, no application boot or live services):
`npm test -- --runInBand --runTestsByPath src/feezback/webhook/feezback-webhook-auth.spec.ts src/feezback/webhook/feezback-webhook-auth.http.spec.ts`.
The HTTP fixture loads only the two controllers with mocked downstream services,
the existing activity interceptor and global exception filter. It checks the real
response statuses and side-effect boundary, including the unchanged public GET
probe. Compilation remains to be verified in the deferred pass.

## Release dependency and follow-up

- An authorized operator must verify that Feezback supplies `x-feezback-secret`
  and that the existing `FEEZBACK_WEBHOOK_SECRET` configuration matches. Do not
  send credential values to chat. If the router is used, its environment also
  needs the matching configuration and must preserve the header to the receiver.
- Live compatibility, configured secrets and provider retry behavior are unknown.
  Non-success responses replace the previous success/ignored acknowledgement
  and may cause provider retries. Missing configuration intentionally blocks
  webhook-driven updates; do not deploy before coordinated compatibility checks.
- GET verification remains public and side-effect-free. Accepted payload
  processing, persistence and existing deduplication are unchanged.
- Email/WhatsApp alert delivery, repetition thresholds and operational escalation
  remain open. Static server logs do not mean someone is actively notified.
- Daily maintenance authentication (S8) remains open separately.

## Handoff

- Local implementation only; not integrated, pushed or deployed.
- Changed files: shared webhook authentication helper, processing controller,
  forwarding controller, two focused test suites, nearest Feezback AGENTS.md,
  this task and the security launch review.
- Source/diff review completed; whitespace check passed before local commit.
- Combined verification, authorized subsequently on 2026-12-25: both webhook
  suites passed within 13 backend suites / 126 tests, exit 0 (611.112 seconds).
  HTTP denial/acceptance and safe failure logging used mocked providers only.
- Release build and actual provider/router compatibility remain unverified;
  no claim of release readiness.

## Source delivery — 2026-12-25

- PUSHED: source and verification record delivered at
  52e834f277ee2b39d24c069ea23e730865dae49e. Local main, origin/main,
  codex/integration and origin/codex/integration match after the atomic push.
- Main was fast-forwarded from 7941c3ede with all webinar changes preserved.
  Elazar explicitly authorized this chat to integrate/push after passing checks.
- Production was not accessed or deployed. Provider setup, historical sharing /
  credentials and the open privacy/security follow-ups are not declared resolved.
- This task remains available for its follow-ups; the isolated security worktree
  and original branch are retained. No unrelated worktree or files were removed.