## Purpose

Repository-level operational entrypoints that coordinate verified releases
across the backend Cloud Run service, private smoke jobs, and Firebase Hosting.

## Key files

- `deploy.cmd` / `deploy.ps1` — single-command production release orchestrator with
  `Full`, `Backend`, and `Frontend` targets, an optional local-test skip,
  zero-traffic backend candidate, readiness, exact-image job configuration,
  frontend backup/deploy, full smoke, and rollback.
- `tests/production-release-state.json` — read-only fixture proving sequential
  release numbering and target selection without cloud access.
- `tests/production-release-state-invalid.json` — invalid traffic-split fixture
  proving stage and failure-reason diagnostics.
- `tests/deploy.Tests.ps1` — syntax, fixture, sequence, target, stage-order,
  immutable-revision, and failure-diagnostic regression checks.

## Main flow

`scripts/verify-release [full|backend|frontend]` (or deploy -VerifyOnly) runs the
same local gate function as deployment from a clean committed checkout, before
any cloud tool discovery/authentication/fetch/service lookup. It can run on a
feature branch; deployment still requires clean main matching refreshed origin/main.
It rejects SkipLocalTests. Success means local release checks only: Docker shared
source dependencies, tests and package builds; actual image/readiness/live smoke
remain deployment gates. It uses the same caches in the same checkout, never
shares node_modules between worktrees, and leaves production untouched.

Backend tests and smoke configuration tests have independent success records.
A later compilation failure does not erase their success for identical inputs;
changed inputs, corrupt records, failures or Rebuild force execution. Dependency
installation uses npm ci --no-audit --no-fund; this does not change dependencies
or the release tests. Dependency vulnerability auditing is not repeated by npm ci.

Follow [focused release verification](../docs/coordination/QUALITY_GATES.md#focused-release-verification)
by default. The authorized operator follows the [focused deployment procedure](../docs/operations/production-smoke.md#focused-deployment)
after review. The bare deploy command still runs the broad local suites.
For full verification use scripts/verify-release then scripts/deploy with
the same target and unchanged inputs.

Run verification once per release candidate, not after each small development edit.
The normal deploy command still performs missing/invalid local checks automatically.
The verification/cache fixtures run offline; do not launch the full application
suite or an actual deployment merely to test these PowerShell orchestration changes.

1. Require a clean `main` exactly matching `origin/main` and authenticated
   deployment sessions. On Linux only, preflight installs or validates locked smoke dependencies
   and records a temporary blank page with the selected Playwright browser on
   every target, including VerifyOnly and SkipLocalTests. If FFmpeg is missing,
   run `npx playwright install ffmpeg` from `smoke-tests` as the deployment user.
   Other platforms keep dependency setup in the smoke stage and do not launch
   a browser during preflight.
2. Allocate `rYYYYMMDD-HHmmss-NNNN` from prior script-created Cloud Run
   revision names.
3. Verify/build locally, deploy a zero-traffic candidate from a clean Git
   archive, and run readiness on its tagged URL.
4. Configure private smoke jobs from the candidate's immutable image, promote
   the exact revision, deploy/test a Firebase preview, back up live, promote
   the exact preview version, and run full smoke.
5. On a post-promotion failure, attempt frontend and backend rollback while
   retaining the original failed stage and reason.

Backend-only releases keep candidate readiness, immutable smoke-job updates,
exact-revision promotion, live compatibility smoke, and backend rollback.
Frontend-only releases keep the production build, preview smoke, live backup
and promotion, live compatibility smoke, and frontend rollback.

## Invariants

- Running `scripts\deploy` immediately starts the guarded release; the default
  target is `Full`, while positional `backend` and `frontend` scope it.
- `scripts\deploy -Help` (also `-h`) is side-effect free and must return
  before log creation, authentication, preflight, or any cloud command.
- `Target` defaults to `Full`. `SkipLocalTests` may skip only local Jest and
  smoke configuration unit tests; it must never skip builds, candidate
  readiness, browser smoke, full live signup/login/cleanup smoke, or rollback.
- Never deploy a dirty tree, a branch other than `main`, or a commit different
  from `origin/main`.
- Promote and smoke-test the exact candidate revision/image. After all live smoke
  checks pass, switch to latest only if latest-created and latest-ready still
  equal that candidate; verify 100% latest traffic resolves to it. Failures use
  exact-revision rollback. Never use mutable image tags for smoke jobs.
- Do not run schema migrations, cutover SQL, or production-data maintenance.
- Never print or persist production environment values or credentials.
- Deployment authentication comes only from existing gcloud, Firebase CLI,
  and Git Credential Manager sessions. Every release begins by checking the
  sessions required by its target; open interactive login directly in the terminal only when a check fails, then verify project access again. Never accept passwords as script parameters
  or store credentials in the repository.
- Each frontend release creates its own `rollback-<release-id>` Hosting channel
  with `--expires 3d` before cloning live into it. Record backup success only
  after cloning succeeds; rollback must use that same channel. Retain it after
  success or rollback until automatic expiry. Backend-only runs create none.
- Completed local builds and backend image digests may be reused only with
  matching component Git tree (backend or frontend), shared root/release-script
  inputs, runtime, test policy, deployment context and hashed local
  environment/configuration. Verify local output hashes and remote image
  availability; missing, corrupt or mismatched records rebuild. `-Rebuild`
  bypasses all reuse. Never infer completion from old logs or adopt unrecorded
  artifacts. Keep cache records under ignored `deployment-logs/build-cache/`.
- Dependency reuse requires a recorded successful npm ci with matching package
  manifests/lockfile, Node/npm, hashed local configuration/environment, installed
  hidden-lock hash, installed package-manifest fingerprint and successful npm ls.
  Missing/invalid evidence reinstalls; -Rebuild forces installs too. Do not adopt
  pre-existing node_modules without success evidence or share it between worktrees.
- Keep the full commit/environment key as the in-flight mutation guard, even when
  component content is unchanged. Component cache reuse never relaxes main/origin,
  readiness, exact-image, smoke or rollback protections.
- When a backend image must be rebuilt, Cloud Build publishes the image and
  reuses intermediate BuildKit layers from a separate Artifact Registry cache
  under the service's source-deploy repository. The first build warms the cache.
  `-Rebuild` skips cache import and refreshes the cache on success.
- Every retry rechecks clean main and cloud access, deploys a fresh zero-traffic
  revision by a verified immutable image digest, and reruns readiness,
  private-job setup, browser/live smoke and rollback protection. Never resume
  promotion from a remembered stage number or skip production checks.
- Every stage reports START and COMPLETE, or FAILED with its stage and reason.
- A failed zero-traffic Cloud Run deployment queries only ERROR entries for the
  exact expected revision whose message prefix is explicitly allowlisted. The
  local parser then requires the complete known-safe shape and reconstructs the
  terminal diagnosis from constrained captures. Arbitrary application errors,
  raw logging JSON and stack traces are never retrieved or persisted; an
  unknown error or inability to read logs preserves the original `gcloud`
  failure. The current allowlist contains only catalog-integrity failures.
- Detailed command, test, build, and cloud output streams in real time to the
  git-ignored `deployment-logs/` file printed once at startup; routine details
  and dependency warnings do not flood the operator terminal.
- Every fresh backend build runs `backend/scripts/check-agent-build-context.cjs`
  after dependency installation, including with `-SkipLocalTests`. It checks
  relative imports from agent source and transitive shared modules against COPY
  destinations before bundling in the Dockerfile's agent-build stage. A failure
  stops the release before cloud upload and prevents a completed build cache.
- Native CLI stderr is diagnostic output, not failure by itself. Preserve it in
  the detailed log and classify native success/failure only by exit code;
  PowerShell/cmdlet exceptions remain terminating.
- A child smoke process may expose a concise terminal reason only through the
  explicit `[SMOKE FATAL]` marker. All unmarked child output stays confined to
  the detailed log, preventing arbitrary test/application output from being
  promoted to the operator console.

## Related topics

- `smoke-tests/AGENTS.md` — candidate and post-deployment smoke entrypoints.
- `docs/operations/production-smoke.md` — operator release and rollback policy.

## Local AI development (not deployment)

- Root start-ai.cmd calls start-ai-dev.cjs for local Docker Desktop/Langfuse only.
- --check is read-only; --infrastructure-only is an alias for default startup.
- Never start/build/check frontend or backend, read backend/.env, install
  dependencies, generate keys, apply SQL, or stop an existing process.
- Use existing local Langfuse compose configuration; refuse remote Docker.
- Verify with node --test scripts/start-ai-dev.test.cjs, --help and --check.

## Shared test deployment

- `deploy-test.cmd` / `deploy-test.ps1` deploy Full, Backend or Frontend from any
  clean `test` branch exactly matching freshly fetched `origin/test`. `-Plan` and `-Help` have no side effects.
- Cloud Run is fixed to `taxmyself-prod/me-west1/taxmys16elf-dev`; Firebase is
  fixed to `taxmyself-5d8a0`, `hosting:app`, using `build:dev`. Do not replace
  these with production targets or reuse production smoke jobs.
- All selected installs/tests/builds finish before deploying. Backend source is
  archived from the verified commit with local env/secrets excluded. Existing
  backend runtime settings are preserved. Recheck branch, cleanliness, initial
  commit and fresh remote equality before each cloud write. No stale-ref fallback
  on fetch failure; missing origin/test blocks deployment. Never auto-push or merge.
- Integration into `test` and pushing `test` each require Elazar's explicit
  approval. Test pushes do not require personal testing of main. The separate
  main integration/push approval gates continue to apply to main.
- Native errors fail by exit code. Failures name the stage and stop; there is
  no automatic rollback for this shared test environment.
- `tests/deploy-test.Tests.ps1` verifies plans and mocked orchestration offline.
- Operator instructions: [test deployment](../docs/operations/test-deployment.md).

- Test deployment supports Windows PowerShell 5.1 and PowerShell 7. Detect Windows
  through env:OS instead of the PowerShell-7-only IsWindows variable. The CMD
  launcher uses built-in powershell.exe. Run focused tests under both shells.

- Test preflight checks existing target access and opens interactive gcloud auth
  login or Firebase login --reauth only after that provider's check fails.
  Invoke login directly in the terminal without capture/pipelines; recheck the
  exact service/Hosting access once before builds. Cancellation or persistent
  failure stops; no retry loop, credential storage, or unrelated-provider login.

## Failed production smoke cleanup

After smoke begins, deployment records its exact non-secret run identity under
deployment-logs/. On failure, attempt frontend rollback and backend rollback
independently, then retry unfinished exact-run cleanup even if a rollback fails.
Validate the state version, lowercase run ID, fixed production project/region,
fixed private cleanup job and boolean completion before invoking any job. No
state or completed cleanup means no extra cleanup operation. Report cleanup
failure separately and retain the original failed deployment exit status/reason.
Do not use a remembered run from another release or guess a user by email alone.

## Production progress telemetry

- deploy-progress.ps1 owns display-only timing history, component progress and the
  responsive native-command runner. Stage authorization, success, exit codes,
  interactive auth, readiness, smoke, exact revisions and rollback stay authoritative.
- Windows uses progress bars. Unix prints status lines at stage boundaries, on
  phase changes and every 15 seconds during silent commands. Avoid cursor queries
  even at shutdown. Run `bash scripts/tests/deploy-progress-tty.sh` on Linux to
  exercise success and failure with an unresponsive pseudo-terminal.
- Cloud status is derived only from allowlisted gcloud/Firebase CLI phases; silence
  means waiting for a report. Percent/ETA are labelled estimates, never cloud facts.
- Keep native stdout capture separate from stderr, preserve safe SMOKE FATAL errors,
  and terminate only the runner's own child on cancellation. Never background an
  untracked deployment or concatenate command arguments into a shell command.
- History is bounded, ignored and non-secret, scoped by target/test/cache mode.
  Failed stages are not samples; missing/corrupt history gives unknown ETA. Telemetry
  failures must not replace a deployment failure or change rollback decisions.
- The offline progress tests and terminal demo use only fixtures/child processes.
  No real deployment, credential prompt or cloud write is permitted in them.

Cache Git queries use git -C with the repository root: reading/writing a build
record from backend, frontend, scripts or another current directory must produce
the same key. scripts/tests/deploy-build-cache-real.Tests.ps1 verifies real Git
keys plus package-directory writes/root-and-scripts reads for builds and image
records. This is a regression requirement; mocked Git alone cannot prove it.

The backend google-auth-library 9.15.1 lock resolution satisfies both its existing
9.x Google SDK consumers and Composio's OpenAI optional peer minimum. A clean
npm ci must pass npm ls --all; never suppress ELSPROBLEMS to permit cache reuse.
