# Security: truthful accountant revocation including Drive

- Status: `PUSHED` — source delivered; no production deployment.
- Task manager / worker: security review chat (single worker)
- Worktree: `C:/Users/harel/.codex/worktrees/security-launch-boundaries/taxmyself-dev`
- Branch: `codex/security-launch-integration` (original implementation branch retained).
- Base commit: `cd1bd04c2`

## Approved behavior

Owner revocation blocks new delegated application requests first, removes managed
Drive shares, preserves independent valid entitlements, and visibly retains
incomplete work for retry. No document deletion or banking disconnection.
Last-accountant revocation restores the existing unrepresented-owner behavior.
Further critical fixes require separate approval. Elazar subsequently authorized
the combined verification pass for the existing fixes.

## Approved schema-free implementation

Elazar declined schema changes and explicitly approved reusing REVOKED rows and
fresh verification instead. No entity, SQL, migration or database changes were
made. Scopes and externalCustomerId retain their existing meanings. Results,
recipient snapshots and attempt history are not persisted.

- A narrow conditional UPDATE commits REVOKED before lock/provider work. A
  failed local write stops the operation before any external change.
- Owner revoke and accountant removal share the lifecycle. Accountant removal
  now preserves the row, returns HTTP 200 with the Drive outcome (previously 204)
  and no longer launches untracked fire-and-forget cleanup.
- Owner-only PATCH `:id/retry-drive` accepts only REVOKED records; it checks again
  under the cross-instance Drive lock so an old retry cannot cancel a newly
  authorized grant. Ordinary revoke remains idempotent.
- Owner permission listing retains active and revoked records. REVOKED records
  are freshly inspected under the Drive lock; GET performs no permission deletes.
  Provider/lock failures produce PENDING, never a false COMPLETE. No-store is set.
- COMPLETE means managed folder shares for the currently recorded recipient were
  verified absent. RETAINED explicitly describes an independent valid entitlement.
  PENDING includes unconfirmed reads/removals and supports explicit owner retry.
  Internal folder IDs and provider errors are not returned to the UI.
- Explicit owner re-grant through the existing email/referral consent actions can
  reactivate a retained REVOKED row. This is serialized with Drive work; neither
  listing nor retry grants authority. Scope sets remain those of the chosen flow.
- Settings keeps revoked entries visible, offers retry/refresh, distinguishes
  lookup failure from an empty list, and refreshes owner profile capabilities.
  Earlier list responses cannot overwrite the mutation result; trailing responses
  from a different signed-in identity are ignored.

- Provider removal deletes all matching non-owner user grants, then verifies
  absence with a fresh permissions read. Permission-delete 404 requires a fresh
  successful read; an unreadable folder/owner grant remains an error.
- UsersService returns explicit pending/retained folder IDs and accepts known
  folders for retries; it serializes removal with user-folder provisioning.
- Provisioning rechecks active delegate emails under that same cross-instance
  lock so stale pre-revocation requests cannot re-share afterward.
- Added focused mocked provider/revocation/UI regression specs and updated
  directly affected controller/referral fixtures. Not executed.
- No automatic retry scheduler. A failed attempt survives reload as a retained
  REVOKED row; its current external state is read again on the next owner visit.
- No application boot, live provider calls, secrets, customer data, production,
  main integration, push or deployment.

## Verification plan (deferred)

Deferred focused backend files:
`google-drive.service.revoke-access.spec.ts`, `users.drive-revocation.spec.ts`,
`users.drive-provisioning.spec.ts`, `users.service.spec.ts`,
`users.onboarding-demo-drive.spec.ts`, `delegation.drive-revocation.spec.ts`,
`delegation.controller.spec.ts`, `delegation.service.spec.ts`,
`delegation.owner-grants.spec.ts`, `delegation.legacy-retirement.spec.ts`,
`firebase-auth.guard.spec.ts`. Last-accountant coverage retains revoked rows and
confirms a remaining active accountant still blocks self-approval.

Frontend: `pages/settings/permission-revocation.spec.ts` plus compilation of the
settings and client-panel templates and API consumers. Include the preceding
referral retirement coverage in the combined pass. Backend/frontend compilation
and isolated browser checks remain pending. No tests/builds were executed for
this patch; passing results from earlier commits do not validate it.

Source review and `git diff --check` completed. Local implementation is not a
production attestation or release-ready status; S5 awaits the combined checks.

## Limits requiring operator review

Without a new persisted snapshot, retries use the current recorded email and
folder references. Historical shares to a previous email/folder or a delegation
deleted by older versions cannot be reconstructed from those rows alone. This
limitation is not silently treated as a live historical-share audit. Operators
must review such legacy shares separately before claiming complete historical
cleanup. Files already downloaded cannot be recalled.
Unmanaged file/group/domain grants and folder-name collisions require separate
authorized review. This task has not inspected live permissions.

Fresh read-only checks add provider calls and may delay loading revoked entries;
if unavailable, the UI reports uncertainty. No persisted attempt timestamps,
email/folder snapshots or background retry history are supplied by this version.

## Combined verification — 2026-12-25

- The selected 13 backend suites passed: 126 tests, exit 0, 611.112 seconds.
  They cover Drive removal/verification/provisioning, delegation lifecycle,
  owner boundaries, last-accountant capabilities and the related Feezback fix.
  No live database, provider or application bootstrap was used.
- Direct consumer review found that AddCategoryComponent determines accountant
  presence from the permission-list length. Revoked retry rows must not count.
  MyPermissionsService now returns active grants by default; settings explicitly
  requests revoked history. Legacy active-only responses remain supported.
  Four service regression cases and the settings history-request assertion were
  added to the focused frontend pass. No category/accounting logic was changed.
- Frontend: all 21 cases across the five selected specs passed in ChromeHeadless
  158, exit 0, including the four service cases and settings history assertion.
  The focused config inherits the application's declaration policy; application
  TypeScript diagnostics remained enabled. These behavior specs did not AOT-check
  the settings template; the later production build exposed an enum binding error. One build worker and disabled
  test source maps reduced local resource contention. No live providers were used.
- Release builds remain pending. Earlier deferred-check statements above describe
  the original implementation handoff, not this pass. No backend source changed
  after the successful 126-test pass.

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