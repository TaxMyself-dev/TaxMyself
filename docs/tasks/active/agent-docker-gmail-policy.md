# Agent Docker Gmail policy build fix

- Status: `IMPLEMENTED_LOCAL_VERIFIED`
- Task manager: Codex
- Branch: `codex/fix-agent-docker-policy`
- Base commit: `e0955df3`

## Acceptance criteria

- Copy the shared Gmail policy into the production agent build stage.
- Verify the imported path is available before bundling and build the agent.
- Preserve document behavior and record verification limits.

## Scope

Docker source packaging and its focused regression test. No schema, accounting,
security, external API, production data or runtime behavior changes.
Main integration explicitly authorized by Elazar on 2026-11-29.
Push and deployment require their separate authorization.

## Verification

- Build-configuration tier. Focused image/loader tests: 9 passed, 0 failed,
  using Node 24.22.1, exit 0. Existing source module-type warning remains.
- Agent `npm ci --no-audit --no-fund` with npm 11.6.2: 724 packages, exit 0.
  npm 10.9.9 rejected the existing lockfile as already documented for this
  package; using the Dockerfile's pinned npm version resolved installation.
  Existing peer/deprecation warnings remain; manifests and lockfile unchanged.
- Agent `npm run build` on Node 22.23.5: HTTP and worker bundles produced,
  exit 0. `git diff --check`: exit 0.
- Docker CLI is unavailable, including outside the sandbox. These checks do
  not certify the Linux image. Full image verification remains required.
- No service implementation changed, so unrelated domain suites and frontend
  builds were not selected. The affected package build and packaging tests ran.
- Topic documentation updated in `backend/agent/AGENTS.md`.

## Deployment retry

User requested automatic prevention in the deploy script. Added a mandatory
preflight after backend dependency installation, before tests/build and cloud
upload. It uses TypeScript's import parser/resolver to verify relative imports
outside agent source and their transitive shared dependencies against Docker
COPY destinations. It runs with SkipLocalTests and fails before caching success.
Existing validated build caches remain reusable and include script hashes.

Follow-up checks: 13 image/context/loader tests, including removal of both real
shared COPY entries, a missing transitive fixture, and directory COPY coverage.
Deployment build-cache fixture suite passed, including blocking with
SkipLocalTests and withholding completed cache records after preflight failure.
The full offline `scripts/tests/deploy.Tests.ps1` suite also passed (exit 0).
This source-availability gate does not replace Linux image build verification.

Run the release orchestrator from its beginning after authorized main delivery.
It revalidates prerequisites and readiness and reuses only matching cache records.
The backend tree change invalidates backend build/image reuse. The follow-up
release-script change also invalidates frontend build reuse because scripts
are shared cache inputs. Dependency records may still match. Do not resume by
skipping to stage 8.

## Main integration verification (2026-11-29)

- Fetched origin/main; local main and remote main both at `e0955df3`.
- Reviewed the complete main-to-candidate diff and `git diff --check` (exit 0).
  The candidate retains the verified agent build, 13 passing focused tests,
  and passing offline release suite recorded above.
- Effective local launch configuration: frontend 4200, backend 3000,
  frontend API `http://localhost:3000/`. Verified both launchers with
  `--print-config`, Angular serve/start options, environment.ts, local backend
  PORT=3000 and process overrides. No ignored ports.json override exists.
  No deployment configuration or environment files changed.
- Direct fast-forward from the reviewed feature branch is used because the
  local codex/integration branch contains an unrelated unmerged commit
  `bf682e70`. That work is outside this approved fix.
- Docker CLI is unavailable; full Linux image verification remains pending
  before deployment. Main integration approval does not claim this check passed.
