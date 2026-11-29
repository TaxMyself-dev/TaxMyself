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
Main integration, push and deployment await explicit user authorization.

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

Run the release orchestrator from its beginning after authorized main delivery.
It revalidates prerequisites and readiness and reuses only matching cache records.
The backend tree change invalidates backend build/image reuse. Frontend and
dependency records may still match. Do not resume by skipping to stage 8.
