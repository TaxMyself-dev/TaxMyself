# Frontend transaction cache

Status: LOCAL_MAIN_INTEGRATED; manual verification and GitHub push approval remain separate.
Base: b2ce662ae6551fe73d9eaa7e5b616988e4d8afb5; branch codex/transaction-cache.
Worktree: C:/Users/user/Keepintax/TaxMyself-transaction-cache (attached to this chat).

Acceptance met: five-minute tab-memory cache for home pending rows and cashflow lists; stale rows shown immediately with a background refresh; identical entry/status requests coalesced; successful mutations and new terminal sync invalidate; owner/client/business/query isolation; identity changes cancel pending reads and discard snapshots. Authorization errors remain visible to the existing auth interceptor. Cashflow combines latest table responses; both pages clear their loading flag on the first readable result.

No schema, accounting, backend, provider API or production changes. Security: financial rows remain only in tab memory; tokens are absent from cache keys. Backend .env was copied from the primary checkout and verified ignored; landing/.env.development was copied without a tracked diff. Dependencies were independently installed with npm ci --no-audit --no-fund. No development servers were started.

## Verification on final executable tree

From frontend:

```powershell
npm test -- --watch=false --progress=false --browsers=ChromeHeadless --include=src/app/interceptors/transaction-cache.interceptor.spec.ts --include=src/app/shared/auth/identity-session-storage.service.spec.ts --include=src/app/pages/transactions/transactions-disconnected.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --ts-config=tsconfig.transaction-cache.spec.json --karma-config=karma.transaction-cache.conf.js
```

PASS: 33/33, Chrome Headless 158, Node 24.13.0. Covers TTL/stale refresh, concurrent deduplication for all three endpoints, mutation/sync invalidation, error handling, caller-copy isolation, owner/client/business/filter separation, logout/account/client lifecycle, authoritative banking permission changes, late-response cancellation, independent cashflow background emissions and immediate cached-row loading state.

```powershell
$env:NG_BUILD_MAX_WORKERS='2'
npm exec --yes --package=node@20 -- node node_modules/@angular/cli/bin/ng.js build --configuration production --progress=false
```

PASS: production build on Node 20.20.2, matching the declared Node 20 engine. Warnings: initial bundle/SCSS budgets, unused InboundEmailComponent import and CommonJS optimization bailouts. Build log: ignored frontend/transaction-cache-build-node20.log. Test log: ignored frontend/transaction-cache-tests.log.

Earlier diagnostics: initial bounded cache batch passed 11/11. An initial production build passed during intermediate edits and is not final-revision evidence. Two later Node 24 builds exited with native Windows code -1073741819 without a compiler error, including one with two workers. Using supported Node 20 completed successfully without changing project dependencies or the machine's installed Node. An unsupported Karma --port CLI flag was replaced with a dedicated config. Consumer compilation required node types in the isolated tsconfig; missing test mocks for cashflowPreferencesChanged$ and direct-notice signals were repaired without weakening assertions. The intermediate consumer run was 23 passed/7 failed before those fixture repairs; final result is 33/33.

Diff review and git diff --cached --check completed. No snapshots updated. Repository-wide tests and backend tests/build were not run: the change boundary is frontend transaction state and its direct consumers. Interactive testing against a logged-in server was not performed; HTTP behavior was verified using HttpTestingController and page regressions.

Local main was verified unchanged at the base revision during completion. No integration or push was performed. Keep this worktree until integration is explicitly authorized; cleanup is only authorized after successful approved integration and integration checks.

## Navigation regression correction — 2026-11-30

Starting revision: cb2b04ca44fd9cd4a3122a191f464aeddc384c95, same feature worktree. Reported symptoms: pull error on returning to cashflow, rows briefly disappearing after initial pull, and delayed/flashing rows on returning home.

Acceptance: fresh cache hits must not wait for Firebase token acquisition; readable banking rows must survive running/failed background refresh and source reassignment; transient status-GET failure must not become a failed banking pull; actor/client/business isolation and mutation/sync invalidation must remain intact.

Diagnosis: four bounded regression cases all failed on cb2b04ca before executable edits. They reproduced a blocked warm-cache read, a changed outgoing client/business while waiting for a token, a loading overlay hiding retained rows, and a 503 status GET turning into a synthetic failed pull through an unchecked null dereference. The home async-pipe source also changed on every read, dropping its latest value until a replacement request completed.

Fix: cache consulted before token acquisition for a verified matching actor; cold requests retain the complete auth/error path and immutable per-subscription identity snapshot (including null scopes). Home rows use a stable replay stream, with superseded/destroyed readers unsubscribed. Retained desktop/mobile rows stay visible through background reads/sync and refresh-trigger failures. Poll logging accepts null status responses, preserving retry behavior.

### Focused test commands and results

Diagnostic command from frontend:

```powershell
npm test -- --watch=false --progress=false --browsers=ChromeHeadless --include=src/app/interceptors/transaction-cache-navigation.spec.ts --ts-config=tsconfig.cache-navigation-diagnostic.spec.json --karma-config=karma.transaction-cache.conf.js
```

Before fix: 4/4 failed as reviewed above, not fixture or baseline noise. After the first fixes: combined suite 71/71 passed. This intermediate result preceded the final stable-dashboard-source change and is not the final revision's full-run evidence.

Final command from frontend:

```powershell
npm test -- --watch=false --progress=false --browsers=ChromeHeadless --include=src/app/interceptors/transaction-cache.interceptor.spec.ts --include=src/app/interceptors/transaction-cache-navigation.spec.ts --include=src/app/shared/auth/identity-session-storage.service.spec.ts --include=src/app/pages/transactions/transactions-disconnected.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --include=src/app/services/sync-status.reliability.spec.ts --include=src/app/components/generic-table/generic-table.component.spec.ts --ts-config=tsconfig.transaction-cache.spec.json --karma-config=karma.transaction-cache.conf.js
```

Final executable tree: PASS 76/76, Chrome Headless 158 on Node 24.13.0. New coverage includes immediate stale rows before token acquisition, immutable contexts for concurrent subscriptions, null business/client snapshots, actor replacement before token response, stable dashboard source through pending refresh, and actual desktop/mobile row visibility. Existing retained-row loader expectations were reviewed and changed to the user's requested no-disappearance behavior; empty and non-opted-in loading behavior remains covered. No snapshots or thresholds were weakened. Logs are ignored: frontend/cache-navigation-before.log, cache-navigation-after.log and cache-navigation-final-tests.log.

### Production build

```powershell
$env:NG_BUILD_MAX_WORKERS='2'
npm exec --yes --package=node@20 -- node node_modules/@angular/cli/bin/ng.js build --configuration production --progress=false
```

PASS on final executable tree, Node 20.20.2: build hash dd479daeb2487f9e, 74.471 seconds. Warnings are SCSS/initial-bundle budgets, unused InboundEmailComponent and CommonJS optimization bailouts; no build errors. Diff review and git diff --check passed. Log: ignored frontend/cache-navigation-final-build.log. No backend changes, schema/provider/accounting changes or production operations. No interactive authenticated-server test was performed. Servers previously closed at the user's request have not been restarted. Main integration and push remain separately gated.

## Authorized local main integration — 2026-11-30

Elazar explicitly requested local main integration. Source commits cb2b04ca and dce0eed0 were merged without conflicts on codex/integration based on current local main 1fd4a713. That main was 19 local commits ahead of origin/main, with no incoming remote commits. The subsequently completed main documentation commit 5fd1a04b was also preserved, yielding integration revision 4b01fc50. Local main was fast-forwarded to this integration revision after the checks below; no push, deployment, database operation or server restart was performed.

### Integrated verification

The exact seven-file focused test command from the navigation-correction section above was run on integration commit d2a06431: PASS 76/76, Chrome Headless 158 / Node 24.13.0. Log: ignored frontend/cache-integration-tests.log.

The same production build command documented above was run on that integration tree using Node 20.20.2 and NG_BUILD_MAX_WORKERS=2: PASS, hash 8e579da5c24cc455, 267611 ms. Log: ignored frontend/cache-integration-build.log. Warnings: SCSS/initial bundle budgets, unused InboundEmailComponent import and CommonJS optimization bailouts. No test or compiler failures.

The later main merge 5fd1a04b and delivery-record changes affect documentation only. The verified frontend tree is 62f33704eb18d3ddf54e479bd3e7bcbb4c26920b and is unchanged in delivered main. git diff --quiet d2a06431 HEAD -- frontend backend confirmed no executable changes after the integrated run. Reviewed the complete task diff and git show --check; no secrets, environment files, dependencies, caches or evidence logs were committed. No broader frontend suite or backend tests/build were required for this frontend state/shared-table boundary. An authenticated interactive browser check was not performed.

Before integration, main's effective local launch configuration was verified by node frontend/scripts/start-local.js --print-config (4200/3000, http://localhost:3000/) and node backend/scripts/start-watch.js --print-config (3000, synchronize=false). backend/.env PORT=3000, process PORT unset, no .local-ai-dev/ports.json override in main, and environment.ts API remained http://localhost:3000/. Feature 4201/3001 overrides stayed ignored in their worktree. frontend package and lockfile were unchanged, so the worktree's independently installed dependencies were reused.

The existing untracked main artifact backend/journey-timings.local was preserved and not staged. Main's source revision is 4b01fc50; the final delivery-record commit changes documentation only. No GitHub publication is authorized: Elazar must personally test current local main and explicitly approve pushing it.

### Worktree cleanup decision

Retained C:/Users/user/Keepintax/TaxMyself-transaction-cache because active frontend/backend development servers still use it (observed listeners 4201 PID 696 and 3001 PID 33344; Nest watcher PID 32624). Removing it would disrupt active work. The worktree has no tracked modifications or important untracked source files. Branch codex/transaction-cache and both original commits are preserved and reachable from main; codex/integration holds the integration record. Environment/config files and local data remain in the retained worktree; no removal, private-backup creation or storage recovery was performed. Cleanup should resume only when those servers no longer need the worktree, with fresh status/HEAD checks and a verified private backup before git worktree remove without force.

## Requested server shutdown and completed cleanup — 2026-11-30

Elazar explicitly requested stopping ports 4201/3001 and removing the cache worktree. Stopped frontend PID 696 and Nest watcher PID 32624 with its server descendants, including backend PID 33344. Verified both ports free and no remaining Node process referencing this worktree before removal.

Verified exact target C:\Users\user\Keepintax\TaxMyself-transaction-cache, HEAD b228a95c36f53451dfc7eb5ed96f007d1597f663, branch codex/integration, clean tracked/staged/untracked Git status, and that both this HEAD and codex/transaction-cache are ancestors of local main. The primary checkout was never a removal target.

Before removal, backed up all 18 ignored non-reproducible local files (including backend/.env, local port/environment configuration and logs) to C:\Users\user\AppData\Local\CodexPrivateBackups\transaction-cache-20261130-231932. This location is outside any Git worktree and has restricted current-user/SYSTEM permissions. Every copied file's SHA-256 was checked against its source; manifest.json records paths, lengths and hashes without printing secrets. Backup payload: 486,952 bytes. Dependency folders and reproducible build/test caches were excluded from the backup.

Used git -c core.longpaths=true worktree remove without force. Git removed all contents and registration but exited 255 because Windows processes held the empty root directory. Read-only process-directory inspection identified two idle cache terminals (4208/28932) and its JSON language worker (30880). Rechecked their exact current directories, command lines and absence of child processes; closed only those terminals/worker, leaving VS Code and unsaved editors open. Removed the already-empty, unregistered root with non-recursive Remove-Item -LiteralPath. Verified the directory no longer exists. Preserved codex/transaction-cache, codex/integration and their commits. Measured removed worktree file payload: 8,050,137,423 bytes (approximately 8.05 GB logical file size); physical free-space delta was not measured. No executable changes, application tests/build rerun, push, deployment or database operations were needed for this cleanup. The main checkout's existing untracked backend/journey-timings.local artifact remains untouched.
