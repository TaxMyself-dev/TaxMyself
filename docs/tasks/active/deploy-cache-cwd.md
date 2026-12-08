# Deployment cache working-directory stability and dependency validation

- Branch: codex/deploy-cache-cwd
- Base: ac9e0eb9, verified equal to origin/main at task start.
- Status: INTEGRATED_LOCAL_MAIN
- Isolation: primary checkout, active deployment process, artifacts, build cache,
  installed dependencies and cloud resources are not modified by this task.

## Cache key

- Reproduced with real Git: ls-tree HEAD depends on cwd. Builds written inside
  backend/frontend therefore had different shared-input keys from root reads.
- Fix: anchor all cache Git queries and the full mutation guard with git -C
  repositoryRoot. Keep artifact hashes, context/runtime/test policy, clean-main,
  immutable digest and cloud safety checks intact. Do not adopt unrecorded builds.
- Regression: baseline real fixture failed with working-directory mismatch.
  Fixed real fixture passed cross-directory keys and save/read behavior on PS5.1.
  Final image-record and mutation-guard assertions also passed on PS7.
  Production deploy.Tests.ps1 passed under both PS5.1 and PS7.

## Dependency validation

- Reproduced after independent clean npm ci: npm ls --all exits 1. OpenAI 7.57.0
  under Composio requires optional google-auth-library >=9.15.1 <12, but runtime
  resolves the shared locked 9.8.0. Reinstalling the same lock reproduces it.
- Repair: root google-auth-library lock entry 9.8.0 -> 9.15.1 with registry
  integrity metadata. Dependency ranges are identical; unrelated nested 10.x/11.x
  entries and package.json are preserved. npm validation is not weakened/skipped.
- Final independent clean npm ci passed; npm ls --all --parseable now exits 0.
  Actual Composio/OpenAI resolution is 9.15.1; Firebase Admin and Google Storage
  loaded offline. The first SDK diagnostic used a non-exported package.json
  subpath; corrected to the supported package entrypoint, without code changes.
- Four mocked SDK-consumer suites passed 40/40 tests in 149.809s with the test
  process set BelowNormal to avoid competing with the active deploy. Nest build passed.

No schema/accounting/credentials or production operations. No main integration
or GitHub push authorized. Full application suites will be scoped to direct
SDK consumers, not the unrelated hour-long backend suite.

## Commands and evidence

- Baseline: real Git fixture failed at "Backend cache key changes with working directory".
- Fixed: powershell.exe -NoProfile -File scripts/tests/deploy-build-cache-real.Tests.ps1
  passed the cwd checks before adding the extra image assertion; pwsh.exe runs
  passed the final fixture, including backend/frontend writes and root/scripts
  reads, keys from outside the repository, image lookup and mutation guard.
- powershell.exe -NoProfile -File scripts/tests/deploy.Tests.ps1: passed.
- pwsh.exe -NoProfile -File scripts/tests/deploy.Tests.ps1: passed.
- Own worktree backend: npm ci --no-audit --no-fund before and after the minimal
  lock repair; baseline npm ls --all --json exited 1 (ELSPROBLEMS); corrected
  npm ls --all --parseable exited 0. No --force/peer-validation bypass.
- node node_modules/jest/bin/jest.js --runInBand --runTestsByPath
  src/users/auth.service.spec.ts src/guards/firebase-auth.guard.spec.ts
  src/google-drive/google-drive.service.file-access.spec.ts
  src/google-drive/google-drive.service.delete-file.spec.ts
  --json --outputFile=../deployment-logs/dependency-consumers.json: 4 suites/40 tests passed.
- Baseline/fixed dependency reports and original lock snapshot are ignored under
  deployment-logs/. Full backend Jest is skipped: targeted SDK consumers, actual
  clean dependency validation, affected build and release regressions cover the changes.
- Required isolated backend build: node node_modules/@nestjs/cli/bin/nest.js build passed.
- Final diff review and git diff --check passed. Local .env is unchanged.
- Changes to release scripts and backend lock inputs require one fresh verification/build
  after separately approved integration; do not rewrite or adopt the active run cache.

## Authorized local integration

Owner authorized integration only after the active deployment finished, without
pushing. Release r20261203-125131-0038 completed successfully at 13:35 on 2026-12-03
(including signup/login/cleanup and exact-candidate latest routing); no deploy
process remained. Clean main ac9e0eb9 was verified equal to origin/main.
Effective local ports/API were verified: frontend 4200, backend PORT=3000,
http://localhost:3000/, no process PORT override.

Main fast-forwarded to bc1e2401. On that exact executable tree in primary main,
Windows PowerShell deploy.Tests.ps1 and deploy-build-cache-real.Tests.ps1 passed.
Earlier clean-install/full-tree validation, 40 mocked SDK tests and the Nest build
are reused unchanged; main node_modules is intentionally not reinstalled here.
This final integration record changes documentation only. The feature worktree
is removed after verifying the private environment/evidence backup and that no
active process needs it; branch/commits are retained. GitHub push remains pending
owner manual verification of current main and explicit approval.