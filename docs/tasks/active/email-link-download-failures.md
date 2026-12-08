# Link download browser failures

- Status: WORKER_COMPLETE
- Branch: codex/email-import-fixes
- Base: a1df5095 (the consolidated feature branch; same worktree retained).

## Acceptance and scope

- Classify browser startup/namespace failures separately from inaccessible source
  documents and persist only sanitized operational diagnostics.
- Stop repeated launches only after explicit unsupported-sandbox evidence;
  keep direct HTTPS downloads working and preserve sandbox/network protections.
- Always release the browser slot after cleanup errors; bound browser close.
- Offline focused regressions and backend build pass. Preserve existing paid
  reservation, no automatic replay, source ownership and manual handling.
- No main integration, push, production changes, live download replay or AI call.

## Diagnostic evidence

Read-only production metadata: 340 historical links; generic failures distributed
across Adobe (34), Bezeq hosts (36), Stripe/tracking and other sites. Representative
Adobe/Bezeq/tracking failures coincide with child SIGSEGV/SIGABRT messages. Several
social/app-store links were also discovered; filtering them is a separate future
fix, not silently bundled into this commit. Historical error details were absent.
Nullable metadata was handled in the local diagnostic; no source records changed.

Local Linux check used an existing cached Alpine backend image, no app startup:
docker run --rm --network none --user node --entrypoint /usr/bin/chromium
  keepintax-backend:node24-main-candidate --headless --disable-dev-shm-usage
  --dump-dom about:blank
Exit 1: Failed to move to new namespace / Operation not permitted. No sandbox
disabling flags, extra container privileges, paid model calls or real URLs used.
The current Cloud Run browser environment still needs a separately authorized
runtime verification; this code change alone is not a verified fix for all 163
historical download failures.

## Verification

Initial diagnostic sample: browser-failure + link-intake, 2 suites, 24 tests passed
in 97.928 seconds. Cleanup-termination cases were added afterward; final checks
are recorded below. Full Cloud Run/real-supplier success is not claimed.

## Final verification and limits

- From backend: node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/links/link-browser-failure.spec.ts src/email-intake/links/link-policy.spec.ts src/email-intake/links/link-intake.spec.ts src/email-intake/links/link-retained-limit.spec.ts src/email-intake/email-intake-runs.spec.ts src/email-intake/email-scanner-burst.spec.ts src/email-intake/email-run-summary.spec.ts --json --outputFile=.test-tmp/link-regression-final.json
  Final result: 7 suites, 90 tests passed, 55.899 seconds. Synthetic failure
  warnings are intentional test output. An earlier same-scope run exited 1
  without a summary and is not counted as passing; the captured final rerun
  above completed successfully without changing test criteria or source code.
- npm run build passed. No application server was started.
- LINK_SIM_CASES=direct,post,blob,two-step,login followed by
  node test/link-download-simulation.cjs: 5/5 passed on real Windows Chromium,
  local HTTPS/proxy and synthetic PDF fixtures; zero destructive requests and
  zero paid selector calls. This is not Linux/Cloud Run compatibility evidence.
- The Linux about:blank sandbox-restriction reproduction exited 1 as documented;
  it remains a runtime limitation, not a successful browser startup test.
- Docker Desktop was initially stopped, started only for that local reproduction,
  and restored to stopped afterward. Production SQL diagnostic used a READ ONLY
  transaction; its local SQL proxy was closed. No real links were replayed.
- git diff --check and final diff review passed. Relative documentation links
  in the changed feature document were checked separately.
- No schema, accounting, model, quota, environment or public API change. Existing
  LINK_BROWSER_UNAVAILABLE and JSON telemetry fields are reused. No sandbox or
  public-network restriction was relaxed. No main integration, push or deployment.
- Runtime compatibility/second-generation candidate validation remains an
  explicit follow-up before claiming historical browser downloads are fixed.

## Isolated Google runtime verification — 2026-12-04

User authorized a synthetic Google browser check, without changing production.
Current branch revision b33b50b4 was NOT deployed: the probe reused the exact existing
production image digest 297c0fd2ba496c496b6c6c8e3980d6a18375e856e97dd67666cb325e7ddd08ef
from cloud-run-source-deploy/taxmys16elf-prod in me-west1.

Temporary Cloud Run Job: kt-browser-probe-20261204, project taxmyself-prod,
me-west1; 1 CPU / 2Gi, one task, parallelism 1, max retries 0, timeout 180s.
Dedicated temporary service account had no project IAM role bindings. Job had
no configured secrets/environment, Cloud SQL connector or VPC connector. Its
command ran only a synthetic Node probe, never Nest/main, cron or any import.
Fixture HTTPS was on loopback. Only fixture.example.org resolved through the
test network adapter; all other destinations were rejected. No customer URLs,
database reads/writes, real AI calls, Gmail or Drive operations were used.

The probe embedded the existing test/link-download-simulation.cjs child fixture,
synthetic PDF and one-day synthetic TLS key/certificate. Absolute module paths
pointed to image dist/node_modules. Chromium retained its sandbox; no
--no-sandbox, sandbox-disabling options or extra container capabilities were used.
Certificate trust was pinned only to the generated fixture certificate.

Commands: node cloud-browser-probe.cjs prepare; node --check
output/cloud-browser-probe/probe.cjs; node cloud-browser-probe.cjs create;
node cloud-browser-probe.cjs execute; node cloud-browser-probe.cjs logs.
The controller invoked gcloud run jobs create/update with a JSON flags file,
gcloud run jobs execute --wait, and logging read scoped to the temporary job.
Controller/evidence are in the local diagnostic workspace, not production code.

Results (all executions exited 1; none counted as passing):

| Execution | Configuration | Passed |
| --- | --- | --- |
| dk98s | Existing image and browser flags | 2/5 |
| vwhpl | Same flags, added process/Chrome diagnostics only | 2/5 |
| ft7nw | Added --disable-gpu to probe only | 2/5 |
| qz8mm | Added --disable-gpu and --disable-software-rasterizer to probe only | 2/5 |

Every execution passed direct PDF download and login-required classification.
POST-triggered PDF, JavaScript blob PDF and two-step download failed. Instrumented
runs identified Chrome/158.0.8127.36, Node v22.22.3 and browser exit SIGABRT, with:
FATAL: content/browser/gpu/gpu_data_manager_impl_private.cc:385
GPU process isn't usable. Goodbye.
Related stderr identified unsupported Vulkan extensions / EGL initialization.
These are actual Google job results, distinct from the earlier local Docker
namespace failure. Simply using the second-generation job runtime did not fix
this image; neither tested graphics flag combination fixed it. The single-task
2Gi reproduction establishes that this specific failure can occur without
user load; it does not invalidate the separately observed historical OOMs.

Zero destructive fixture requests and zero paid model calls in all four runs.
Real suppliers, production network topology and the current branch's built image
were not tested. The exact historical cause for every failed source remains
unproven; matching SIGABRT is corroborating evidence, not source-level attribution.

Follow-up proposal: validate a compatible, pinned Chromium/container combination
with these same fixtures and sandbox intact before proposing any deployment.
No browser flag or image change was applied to production or application code.
Only this task's documentation is committed; backend tests/build were not repeated
for this documentation-only change. Earlier code checks remain as recorded above.

Cleanup: gcloud run jobs delete kt-browser-probe-20261204 and gcloud iam
service-accounts delete kt-browser-probe-20261204@taxmyself-prod.iam.gserviceaccount.com
both completed successfully. Production service generation, revision template,
container image/resources and traffic were identical in before/after snapshots
(generation 463, revision taxmys16elf-prod-ram2gi-20261204). No main integration,
push or production service deployment took place.

## Compatible browser runtime experiment — 2026-12-04

Acceptance: Google-only synthetic download fixtures; Chromium sandbox verified
active, unchanged PDF validation/hash assertions, no customer data or paid AI;
production service untouched. This is runtime diagnosis, not a release validation.

Temporary image built by Cloud Build d4f666bb-9cec-4e98-98b0-2b3c13a37c06:
me-west1-docker.pkg.dev/taxmyself-prod/keepintax-pdf/kt-browser-compat
sha256:1e830c500354a5c96f33f00a017f0c4d06b179cddd8bb9cf1aa75994878337ce.
The synthetic Dockerfile used node:22.22.3-bookworm-slim (base digest
e21fc383b50d5347dc7a9f1cae45b8f4e2f0d39f7ade28e4eef7d2934522b752),
apt chromium/ca-certificates/gosu, and copied only dist/node_modules from the
unchanged production image digest recorded above. The browser wrapper retained
the same profile/UID safeguards, using gosu in place of Alpine su-exec.
Observed Chromium 156.0.8078.114, Node 22.22.3, Puppeteer core 24.17.1.
Puppeteer's official troubleshooting page warns that Chrome does not support
Alpine out of the box: https://pptr.dev/troubleshooting. The tested package pair
is empirical fixture evidence, not a claim that it is the officially supported
version pairing; dependency/browser alignment and supported security updates
must be reviewed when preparing a real candidate build.

Job kt-browser-compat-20261204 in me-west1: exact immutable test-image digest,
1 CPU/2Gi, tasks/parallelism 1, retries 0, timeout 180s. Dedicated temporary service
account had no project role bindings. No job environment/secrets, VPC or Cloud
SQL connectors. No Nest startup, database, Gmail, Drive or real source replay.
Only the synthetic fixture hostname resolved; unrelated background requests were
rejected by the fixture network adapter. No sandbox-disabling or GPU flags used.

Executed commands from the local diagnostic workspace:
node cloud-browser-compat.cjs build (gcloud builds submit --async --timeout=900s);
node cloud-browser-compat.cjs build-status; prepare; node --check
output/cloud-browser-compat/probe.cjs; create; execute; logs <execution-name>.
For expanded runs: prepare --all-cases, update, execute, logs <execution-name>.
Generated TLS fixtures, image recipe, controller and sanitized evidence remain
in output/cloud-browser-compat and cloud-browser-compat.cjs in the local diagnostic
workspace; generated keys/evidence were not added to Git.

| Execution suffix | Application behavior in temporary job | Result |
| --- | --- | --- |
| wxhfk | Unchanged production downloader; initial five cases | 3/5, exit 1 |
| nqz75 | Same behavior, byte/hash diagnostics; all cases | 10/12, exit 1 |
| n44gt | Test-only empty-capture fallback; all cases | 12/12, exit 0 |

All browser launches reported PID and network namespaces and Seccomp-BPF/TSYNC
active via chrome://sandbox: "You are adequately sandboxed." The Alpine GPU
abort did not reproduce in these Debian runs. Changing OS/browser together does
not isolate which package/library change is responsible; no claim is made that
an OS change alone fixes every historical link failure.

The remaining unchanged-code failures were POST download and two-step POST.
Diagnostics showed a captured response buffer of zero bytes, versus the valid
458-byte fixture. Existing downloaded() immediately called checked(captured),
which correctly rejected the empty buffer but prevented collecting the actual
download. A temporary-job-only compiled-code experiment changed the single
condition `if (captured)` to `if (captured?.length)`. Empty captures then fall
through to the existing download-file handling/wait loop. Nonempty responses,
PDF parser validation, size limits and exact fixture SHA-256 assertions stayed
unchanged. No source file in the repository was modified for this experiment.

The final run passed direct, tracking, original/copy choice, embedded PDF, POST,
blob, two-step, ambiguous-selector fixture, login-required, expired, fake PDF
and prompt-injection fixtures. All successful downloads exactly matched the
original PDF; fake PDF remained rejected. Zero destructive requests, zero paid
model calls (the ambiguous case used a synthetic selector), and no browser crash.
Cloud Run marked n44gt successful in 24.63 seconds.

Conclusion: a working sandboxed synthetic combination was demonstrated on Google,
including the separate empty-response handling candidate. This is not yet an
implemented application fix or a fully built/tested release. A production candidate
needs proper dependency installation/build on its selected base, the source-level
empty-response regression test, package/security version alignment, and normal
backend/image checks. Real supplier URLs and production egress were not tested.
No Nest build or Jest suite was rerun for this documentation-only repository change.

Cleanup: the temporary job, service account, exact test image/version and generated
Cloud Build source object were deleted successfully. Before/after production
service snapshots matched (generation 463, revision taxmys16elf-prod-ram2gi-20261204,
same image/resources/traffic). Cloud Build/execution logs were retained as evidence.
No production deployment, main integration or push took place.

Final candidate preparation command was:
node cloud-browser-compat.cjs prepare --all-cases --empty-capture-fallback
followed by node --check output/cloud-browser-compat/probe.cjs, update, execute
and logs kt-browser-compat-20261204-n44gt. Earlier unpatched failed runs above
are preserved separately and are not described as passing.
Documentation verification: complete appended diff reviewed; git diff --check
passed. One root AGENTS.md and no competing root instruction file were found.
No repository Markdown-link checker was found by filename search; the added
primary Puppeteer URL was opened successfully. No new relative links were added.

## Alpine browser compatibility experiment — 2026-12-05

Acceptance: isolated Google synthetic fixtures only; active Chromium sandbox;
unchanged PDF validation, limits and exact SHA-256 assertions. No production
service/configuration change, main integration, DB/Gmail/Drive operation, real
supplier replay or paid model call. Base branch was clean at 07864c6c.

Cloud Build f7a34371-470f-4aeb-8d71-83cfbb397244 succeeded. The temporary image
derived directly from the existing production digest recorded above, retaining
the original app dist/node_modules, Node, Alpine base and browser UID wrapper.
It did not deploy this feature branch's source changes. Image:
me-west1-docker.pkg.dev/taxmyself-prod/keepintax-pdf/kt-alpine-browser
sha256:00083f2950d55cda3a6f662e5681e881b8afbb048a379ce2a837f564196f9b6f.

Observed original base: Alpine 3.24.1; repositories v3.24/main and community;
Chromium/angle/common 158.0.8127.36-r0. chromium-swiftshader was absent.
Mesa 26.1.6-r0 (including DRI/EGL/GL/GLES), Vulkan loader 1.4.347-r0 and musl
1.2.6-r2 were already installed. This rules out claiming all graphics libraries
were missing or that Alpine itself is intrinsically incompatible.

The test Dockerfile ran `apk add --no-cache chromium chromium-swiftshader`
against those same repositories. Resolution updated chromium, chromium-angle
and chromium-common to 158.0.8127.107-r0 and installed matching
chromium-swiftshader 158.0.8127.107-r0. Other listed Mesa/musl versions remained
unchanged. The added files included /usr/lib/chromium/libvk_swiftshader.so and
vk_swiftshader_icd.json. Observed runtime Node 22.22.3 / Puppeteer core 24.17.1.
No cross-release repository, --no-sandbox, GPU-sandbox disabling, unsafe
SwiftShader opt-in, extra container capabilities or GPU hardware was introduced.

Temporary job kt-alpine-browser-20261205, me-west1, used the exact digest above;
1 CPU, 2Gi, tasks/parallelism 1, retries 0, timeout 180s. Dedicated service
account had no project role bindings. No configured env/secrets, VPC or Cloud SQL
connector. Only the fixture hostname resolved to the local synthetic HTTPS
server; unrelated browser background requests were rejected. No Nest bootstrap.

Executed local-controller commands:
node --check cloud-alpine-browser.cjs
node cloud-alpine-browser.cjs build; build-status; build-log
node cloud-alpine-browser.cjs prepare
node --check output/cloud-alpine-browser/probe.cjs
node cloud-alpine-browser.cjs create; execute
node cloud-alpine-browser.cjs logs kt-alpine-browser-20261205-krr4x
node cloud-alpine-browser.cjs prepare --all-cases; update; execute
node cloud-alpine-browser.cjs logs kt-alpine-browser-20261205-jrjbm

Results: krr4x passed the initial five cases, exit 0, Cloud Run 22.74s.
jrjbm passed all 12 cases, exit 0, Cloud Run 24.84s. Direct, redirect, original
choice, embedded PDF, POST, blob, two-step, ambiguous-selector, login, expired,
fake-PDF and injection fixtures all matched their unchanged expected outcomes.
All successful PDFs exactly matched the 458-byte fixture; fake PDF stayed
rejected. Zero destructive requests; zero paid AI calls (one synthetic selector
choice in the ambiguous case). No browser abort. chrome://sandbox reported PID
and network namespaces plus Seccomp-BPF/TSYNC active and adequate sandboxing.

These successful Alpine runs used the existing downloader, with diagnostic
wrappers only. No test-only empty-capture fallback was injected. Thus the earlier
Debian empty-response failure is not a prerequisite to reproducing successful
downloads on this Alpine combination. Its separate robustness candidate remains
unimplemented; this result does not prove an empty capture is impossible elsewhere.

An extra one-case negative control used the same image/browser version but
renamed only the SwiftShader .so and ICD files inside that disposable execution.
Preparation: node cloud-alpine-browser.cjs prepare --blob-only --without-swiftshader
followed by syntax check, update, execute and logs. No package, application source
or sandbox configuration was changed for this comparison.

Negative-control execution 4c5sd failed 0/1, exit 1: Chrome 158.0.8127.107 exited
SIGABRT with the same FATAL gpu_data_manager_impl_private.cc:385 / GPU process
isn't usable message. This controlled comparison isolates a necessary role for
the SwiftShader files in the tested environment; a browser patch update alone
did not eliminate the failure when those files were hidden. This is stronger
evidence than the earlier Alpine-versus-Debian comparison. The negative control
is intentionally recorded as failing, not included in successful test counts.

Local artifacts: controller cloud-alpine-browser.cjs and output/cloud-alpine-browser
in the diagnostic workspace; no generated certificates, keys, app output or raw
logs were added to Git. A first full-report save failed locally with ENOSPC;
verified duplicate prior probe logs were removed, an owned log was compressed
losslessly, and the same cloud execution's logs were fetched successfully.
No runtime result or test threshold was changed to address that local failure.

Scope limit: synthetic browser compatibility is demonstrated, not a full release
validation or proof of the cause of every historical failed link. A real candidate
still needs a source Dockerfile change with reproducible package selection,
appropriate dependency/browser version review, a full image build, existing image
contracts and focused backend checks, then isolated verification of that exact
candidate before any separately approved production deployment. No backend source
change was made, so Jest/Nest builds were not repeated for this documentation task.

Cleanup commands: node cloud-alpine-browser.cjs cleanup; image-cleanup;
verify-cleanup. Temporary job, service account, exact test image/version and
Cloud Build source object deletion requests completed successfully. Production
service snapshot was identical before/after (generation 463, revision
taxmys16elf-prod-ram2gi-20261204, same image/resources/traffic). Cloud build and
execution logs are retained as evidence. No production deployment, main merge
or push was performed. Only this task's findings are committed to the same branch.

Deletion was independently verified: account absent from project list; job, image
and uploaded source returned not-found. Documentation-only gates: appended diff
reviewed, git diff --check passed; root instruction discovery confirmed AGENTS.md.
No new Markdown links were added. Existing repository Markdown checker discovery
is recorded above; application tests/builds were not run for this prose-only diff.

## Full Alpine application image and bounded validation — 2026-12-05

User authorized the actual packaging change, a full application build and bounded
runtime/resource checks without touching production. User had no real supplier
test links and requested generated examples. Supplier testing below uses fictional
Hebrew fixtures, not real Adobe/Bezeq/Stripe endpoints or customer documents.

Implementation: backend/Dockerfile declares CHROMIUM_VERSION=158.0.8127.107-r0
as a build argument and installs exact matching chromium/chromium-swiftshader in
development and production stages. Production build verifies libvk_swiftshader.so
and vk_swiftshader_icd.json exist. Existing Alpine/Node base, application runtime
user, UID-dropping wrapper and sandbox settings are unchanged. No runtime env,
schema, accounting/API, frontend or document-processing source change. Pin
updates are explicit; unavailable packages fail closed rather than drifting.

Build context: 1540 tracked, filtered backend files / 13,518,476 bytes; env,
credentials/keys, local data, dependencies and outputs excluded. Source base
ff18e9a0 plus the reviewed Dockerfile patch. Executable content was copied from
the worktree and rebuilt, not borrowed from the existing production image.
The accidental duplicate generated worktree context was compared file-by-file
by SHA-256 with the retained diagnostic copy and removed (1540 identical files).

Full Cloud Build 94ea9ff8-8a07-4930-a790-c8a0f254b828 succeeded, including clean
npm installs, Nest compilation, agent i18n/bundle build, production dependencies,
all backend/font/assets and AGENT_IMAGE_LOAD_OK from the actual shared loader.
Validated image: me-west1-docker.pkg.dev/taxmyself-prod/keepintax-pdf/kt-alpine-full
sha256:ab3cc28b25483bb05d6e427d46c52e1c0e28c5a216ef02389e10fd0fc72e5832.
Node22.22.3, Alpine3.24.1 and chromium/angle/common/swiftshader158.0.8127.107-r0
were confirmed from the running image. Builds were slow mainly because of clean
npm installs. Slow SDK status/log reads were replaced by bounded direct REST reads
using a cached authorization token only in memory, never printed or persisted.

Focused checks on the Dockerfile change:
- node --test backend/scripts/check-agent-image.test.cjs:10/10 passed.
- From backend: node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/links/link-browser-failure.spec.ts src/email-intake/links/link-policy.spec.ts src/email-intake/links/link-intake.spec.ts --json --outputFile=.test-tmp/full-image-link-checks.json
  3 suites/67 tests passed in 73.408 seconds.
- Full Docker build ran npm run build for backend and agent; both passed.
No repeated routing/AI broad suite or frontend build: those sources are unchanged.

Runtime: exact image digest in kt-alpine-full-20261205 job, me-west1;1CPU/2Gi,
tasks/parallelism1,retries0,timeout180s. Dedicated account has no project roles;
no configured secrets/env, SQL/VPC connectors or Nest startup. Synthetic HTTPS
fixture-only resolution rejects all other browser destinations. No paid AI,
real supplier/customer link, DB, Drive or Gmail operation. No sandbox-disabling
flags or additional container capabilities.

Probe creates a PDFKit test document (explicitly not a tax invoice) with shipped
Simpler-Regular.ttf, validates actual Sharp PNG encode/decode, and downloads the
exact generated 4847-byte PDF through production LinkDownloader/PdfInspection.
Expected outcome, size/format/parser and SHA-256 checks are unchanged. Synthetic
selector handles ambiguous case, never a paid provider. Three added supplier
fixtures cover Hebrew direct link, JS POST/blob download and two-step navigation.
The downloaded PDF is not an AI extraction/accounting acceptance test.

Functional execution qfgp6:15/15 passed;Cloud Run success33.35s. Sandbox reports
6/6 adequate with namespaces/Seccomp-BPF;Sharp and embedded-font PDFKit checks
passed;zero destructive requests or FATALs. No empty-capture patch injected.
Container counters covered the measured 27.874s application probe:17.032739 CPU
seconds,average0.611062vCPU,peak680.28125MiB,final443.792969MiB,254 samples.
Counters were cgroup v1 memory.usage_in_bytes/cpuacct.usage;memory limit confirmed
2147483648 bytes. Samples every100ms include all Node/Chromium processes and
native PDF/image smoke in this isolated container, not a running Nest/AI workload.

Controller/evidence: cloud-full-alpine.cjs, direct-build-status.cjs,
direct-full-job-status.cjs and output/full-alpine-image in diagnostic workspace.
Commands: build;direct-build-status;prepare --all-cases --supplier-fixtures;
node --check output/full-alpine-image/probe.cjs;create;execute;
logs-direct kt-alpine-full-20261205-qfgp6. A first log fetch needed pagination;
the reader was fixed and the same successful execution was fetched again without
repeating tests. Functional logs/report/execution preserved under functional-*.

Bounded-load command: prepare --all-cases --supplier-fixtures --bounded-load;
syntax check;update;execute --async. This uses four rounds of vendor-js,
vendor-two-step and blob,12 sequential browser downloads (one service browser
slot). It does not establish multi-user production capacity or full-app headroom.

Bounded execution 4rshz:12/12 passed,Cloud Run success47.69s,12/12 adequate
sandbox reports,Sharp/PDFKit smoke passed,zero destructive requests/FATALs.
Measured interval41.412s:22.598429 CPU seconds,average0.545698vCPU,
peak677.738281MiB,final451.921875MiB,389 samples at100ms target interval.
All12 successful downloads matched the generated PDF exactly. Memory limit was
again2147483648 bytes. Neither run exhibited an OOM or browser crash. This is a
bounded sequential sample, not a soak test, concurrency capacity guarantee or
evidence of headroom with a full Nest server and AI workers running alongside.
Resource ratios are averages over the measured interval, not peak CPU percentages.
The CPU1/2Gi configuration sufficed for these exact tests; no CPU/RAM change made.

Functional and load reports/structured logs are retained separately. Both exact
execution outcomes were independently read from the Cloud Run v2 execution API.

Remaining acceptance limits: real supplier/session/expired signed-link behavior
and concurrent full Nest/AI workloads are untested. Keep these distinct from
synthetic compatibility success. No main integration, push or deployment allowed
by this task. The exact validated full candidate image is retained privately for
review; delete the non-running temporary job/account/source upload after checks.

Cleanup completed and was independently verified: temporary job/account/source
upload absent; existing production generation463/revision taxmys16elf-prod-ram2gi-
20261204,image/resources/traffic snapshots identical. The candidate image above
is deliberately retained privately and its registry digest was verified, to allow
review/deployment of the exact tested artifact without another clean rebuild.
It is not serving traffic. No source reset or historical retry was performed.

Built Dockerfile SHA-256 E7AAE970916CC248BA872F0A0BD35E69266AC9EF013C19EC187BC146CF3E0221
matched the worktree Dockerfile before delivery. Only documentation changed after
the build; the final executable tree matches the tested source context. Final checks passed: git diff --check, full diff review, git show --check and two changed-document local Markdown links. Root AGENTS.md discovery was verified.

## Full application HTTP acceptance with an isolated database — 2026-12-05

User explicitly authorized running the exact new image with a test database and
checking central application/backend flows without touching production. This
supersedes the development-only no-Nest/no-live-DB restriction for this scoped
acceptance run. No application code changed in this task. Executable branch
revision remains 4a028434 and the exact retained image was used:
sha256:ab3cc28b25483bb05d6e427d46c52e1c0e28c5a216ef02389e10fd0fc72e5832.

Read-only preflight verified Cloud Run taxmys16elf-dev, MySQL keepintax-dev on
34.165.27.179 and Firebase taxmyself-5d8a0. A new scratch database
kt_browser_qa_20261205_bdadc2 received only the structure of126 DEV tables, no
customer rows. Dedicated ktbqa_bdadc2 had privileges only on this scratch schema.
The running image proved this boundary by failing to SELECT existing DEV.user.
TypeORM synchronize, automatic seed, all scheduled jobs, mail queue, task dispatch
and paid AI were off. Existing shared DEV schema and data were not modified.

Security preflight rejections were resolved through safer configuration: no DEV
env/credential file was exported locally; actual Firebase key and random SQL
password were supplied via two temporary DEV Secret Manager secrets, versioned
references and secret-specific accessor rights for the temporary runtime identity.
Secret Manager was initially disabled; it was enabled only in taxmyself-5d8a0,
not in taxmyself-prod, and restored to disabled after cleanup. All such secrets,
versions, accessor bindings and temporary runtime identities were removed.
No existing backend-service credentials/configuration or traffic was modified;
manual IAM grants were confined to the two newly created secret resources.

Temporary job kt-app-qa-20261205-bdadc2 ran the immutable image with1CPU/2Gi,
one task, retries0,600s timeout. A test parent started the real dist/main.js with
its actual AppModule, controllers, guards, services and MySQL repositories, then
exercised HTTP on loopback. No application providers were mocked/replaced.
The extra preload fenced outbound HTTP to required Google Auth/Storage and local
targets. No production DB/Drive/banking/payment/AI/email credentials were supplied.
Mandatory billing/SHAAM startup settings used disabled synthetic values only.

DEV Firebase created two owned synthetic identities, exercised custom-token and
real email/password login plus refresh-token exchange, and verified tokens. Email
verification was pre-set on these test identities; no verification or welcome
email was requested. No existing identity/password was used or changed.

Execution evidence (same application image throughout; changes were QA fixtures,
required dummy startup settings and explicit Google OAuth egress paths):

| Execution suffix | Result | Interpretation |
| --- | --- | --- |
| fskxc | 2/3; exit1 | DB boundary/Auth passed; missing SHAAM dummy startup config |
| n4n25 | 12/16; exit1 | Missing DTO totals/query parameter and OAuth egress in test |
| tlv2l | 15/16; exit1 | All broad flows except second Storage OAuth token endpoint |
| 8hcw2 | focused5/5; exit0 | Auth/DB/boot prerequisites and affected profile-storage flow |

The first two diagnostic failures were inspected before corrections. The document
payload was aligned with the real DTO/service (totalDiscount=0 and totals); catalog
was given its required businessNumber query. Both Google OAuth endpoint exceptions
were matched to the actual Firebase/Admin/Auth library code. No production logic,
authorization guard, validation threshold or schema was weakened for a pass.
Separate unresolved API robustness finding: totalDiscount is optional in the DTO,
but transformDocumentData assigns it to disSum and calls toFixed without a default.
Omitting it produced HTTP500 before any document save/PDF rendering. Supplying0
matches the normal frontend contract and passed; the missing-field case remains
an observed failure, not a fixed or passing negative test. This pure application
code is unchanged by the Chromium packaging commit and is a separate follow-up.
Before the broad corrected run, only the owned scratch tables were reset after
verifying that every user was one of our two identities. No reset was done on
the original DEV database. Test user IDs were reserved from900000000 onward to
avoid sharing ordinary DEV image-storage numeric namespaces.

Passing coverage, with real HTTP/database operations:

- Real full Nest bootstrap and root/public cities endpoint.
- Missing, invalid and unregistered authentication rejection.
- DEV Firebase identity/session, password sign-in and token refresh.
- Signup persists user, business and trial subscription atomically.
- Conflicting business signup returns409 and rolls back the partial new user.
- Authenticated profile read/update/persistence and sign-in endpoint.
- Business listing scoped to owner; second user sees no first-user business.
- Client creation/read/update/delete; foreign-owner update404 and empty reads.
- Document draft save/load/delete persisted through real MySQL transactions.
- Actual document-preview HTTP renders a27186-byte readable one-page PDF via
  Chromium and shipped fonts; it is a price-quote preview, not real issuance.
- Documents/catalog read endpoints return valid responses on the empty catalog.
- Actual Sharp profile PNG upload to DEV Firebase Storage, authenticated download,
  other-user404, API reference removal and subsequent404. Physical test object
  was explicitly deleted in test cleanup; API removal alone clears its reference.

Sixteen distinct checks were covered successfully across the broad15/16 run and
the targeted successful storage rerun. This is NOT a claim of a single16/16 green
execution: the focused run deliberately skipped11 already-passing broad checks
and repeated4 prerequisites. No broad backend suite or rebuild was repeated,
because the immutable application image and source were unchanged. Earlier
67 focused tests,10 image-contract tests and full-image build evidence still apply.

Limits: API workflows, not frontend-browser UI; no paid OCR/AI/provider calls,
real Drive provisioning or inbox import, banking sync, payment capture, tax API,
email delivery, final document issuance/expense approval or concurrent load.
Drive provisioning was intentionally unavailable (no Drive credential), with its
background error contained. No unknown SQL columns were observed in exercised
flows. No OOM occurred in the tested1CPU/2Gi runs, but this task did not measure
full-app peak memory/CPU or establish production capacity. The earlier680MiB
fixture measurement must not be presented as the full Nest server's memory use.

Local diagnostic scripts: app-db-test-preflight.cjs, app-db-qa-common.cjs,
provision-app-qa.cjs, enable-dev-qa-secrets.cjs, deploy-app-qa.cjs,
qa-app-runtime.cjs, qa-app-egress.cjs, app-qa-control.cjs,
reset-own-app-qa.cjs, cleanup-app-qa.cjs, verify-app-qa-cleanup.cjs.
Executed commands included node app-db-test-preflight.cjs,
node provision-app-qa.cjs, node enable-dev-qa-secrets.cjs,
node deploy-app-qa.cjs, node app-qa-control.cjs execute,
node app-qa-control.cjs status, node app-qa-control.cjs logs,
node reset-own-app-qa.cjs, then corrected deploy/execute/status/logs.
Final affected rerun: node deploy-app-qa.cjs --profile-only followed by the same
control execute/status/logs commands. Cleanup: node cleanup-app-qa.cjs and
node verify-app-qa-cleanup.cjs. Node --check passed for the QA runner/egress scripts.
Sanitized reports preserved in diagnostic output/app-db-validation: initial-boot,
diagnostic-http,functional-15,profile-focused,cleanup-report,cleanup-verified.
Secrets/tokens/passwords and raw application stdout were not saved to evidence.

Cleanup independently verified: temporary job/SA, scratch schema and SQL user
absent; owned Firebase users/storage object absent; temporary secrets deleted
before the DEV API was disabled again. Original DEV still has126 tables. Both
DEV and production Secret Manager service states are DISABLED, matching preflight.
Existing production/development backend services, traffic, frontend hosting,
production data and historical jobs were never update/delete targets.
The previously validated release image is retained privately, not serving traffic.
No main integration, new push or production deployment occurred.


## Narrow non-document URL filtering — 2026-12-06

User authorized implementation on the existing codex/email-import-fixes branch,
without production access. Base 89ec7db7; acceptance: exact app-detail/profile
destinations are FILTERED before download work, uncertain/redirect/document URLs
retain existing eligibility, no starvation of the ten-document discovery limit.

- Added pure nonDocumentLinkReason: specific Google Play/Apple app paths and
  Facebook/Instagram single-profile paths / LinkedIn company/in paths. Exact
  host comparison; document suffixes and ambiguous social queries/fragments stay
  eligible. No broad supplier/tracking-host exclusion or PDF-suffix requirement.
- MIME discovery propagates LINK_APP_LISTING or LINK_SOCIAL_PROFILE through the
  existing skip field into EmailIntakeStore.recordParts. Existing store persists
  FILTERED; the work query selects only DISCOVERED/RETRY, so no download/browser
  or paid selector work is scheduled for those new sources.
- Maximum ten eligible links plus ten filtered records per message. Normal source
  hashing, attachment processing, owner/sender checks and network guards unchanged.
  Existing historical rows/manual source revalidation are not reset or rewritten.

Final executable tree verification (backend working directory):

- node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/links/link-non-document.spec.ts --silent
  PASS: 1 suite / 28 tests, 38.774s. Covers positive URLs, spoofed hosts, signed/
  tracking/redirect/document URLs, HTML/plain text, bounds/source identity,
  fragment uncertainty and actual reader-to-store FILTERED INSERT arguments.
- node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/links/link-policy.spec.ts src/email-intake/links/link-intake.spec.ts src/integrations/services/gmail-reader.service.spec.ts src/email-intake/email-intake-runs.spec.ts src/email-intake/email-run-summary.spec.ts --silent
  PASS: 5 suites / 91 tests, 123.864s. Synthetic provider/failure logs expected.
  Together 119 distinct tests passed in two runs on unchanged executable sources;
  not claimed as one combined full-suite run.
- node node_modules/@nestjs/cli/bin/nest.js build: exit 0, no app startup.
- node verify-implemented-link-filter.cjs from local diagnostic workspace:
  compiled application helper applied to saved historical 340-row snapshot;
  exact same six candidates as observation, all historically BLOCKED, zero known
  successful exclusions. No network; eight missing source URLs kept unclassified.
- Initial verification caught an incomplete edit (undefined skip), corrected
  before the passing final runs above; initial failed run is not passing evidence.
- Full executable/test/doc diff reviewed; git diff --check and changed-document
  local Markdown targets checked. Repository-wide Jest/frontend build skipped:
  only backend discovery and its reader consumer changed, covered above.

No schema, credentials, environment, accounting or external provider contract
changes. No Nest server, database, Gmail/Drive/AI, production deployment, main
integration or push. Local observation data/URLs are not committed. This narrow
filter covers 6/340 historical sources; it is not a fix for the main import delay
and does not establish that every historical failed URL lacked a document.


## Empty browser capture fallback — 2026-12-06

Acceptance: an empty CDP response buffer must not hide a real browser download;
nonempty bytes retain all existing PDF/page/size validation. Changed only the
captured-buffer guard to require positive length. No timeout, network, sandbox,
file-validation, paid-replay or supplier-auth protections relaxed.

Verification: from backend, node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/links/link-empty-capture.spec.ts src/email-intake/links/link-browser-failure.spec.ts src/email-intake/links/link-retained-limit.spec.ts --silent
3 suites / 15 tests passed in 38.405s. New tests run the actual browserDownload
path with mocked browser/network and real private temporary files: empty initial
and click-triggered response both recover the exact fixture bytes, zero selector
calls; nonempty invalid capture still rejects. Existing cleanup/limits pass.
No production connection, real supplier URLs, AI calls or app startup. Full final
Nest build/combined regression evidence is recorded at the final checkpoint below.


## Import retry evidence and durable paid marker — 2026-12-06

Code review confirmed ATTACHMENT_RETRY already waits one minute and blocks after
five failed attempts. A hard-killed attachment remains DISCOVERED/RETRY for a
later lease; STAGING uploads already recover by owned upload tag/content hash.
No evidence from the saved historical sample proves why the two attachments
failed repeatedly. Therefore no unlimited retry or historical reset was added.

Found/fixed: linkTelemetry replaced linkDownloadMetrics wholesale, so completion
or failure telemetry could discard a prior paidAttemptReserved flag. It now
merges into existing metrics with JSON_MERGE_PATCH inside the same fenced run
transaction. Automatic selection still excludes BLOCKED interrupted links.
Scanner failure logging now preserves bounded sanitized original causes using
the existing emailWorkFailure helper; raw SQL, URLs, headers and bodies excluded.
These changes improve evidence, not retroactive recovery of lost AI outcomes.
Verification/final build evidence follows in the final checkpoint section.

Focused verification: backend node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/email-retry-diagnostics.spec.ts src/email-intake/email-intake-failure.spec.ts src/email-intake/email-intake.store.spec.ts src/email-intake/email-work-failure.spec.ts --silent: 4 suites / 49 tests passed in 52.860s. No live DB execution; SQL transaction/owner/run guards inspected and covered by offline store tests.


## Container-memory backpressure for new email work — 2026-12-06

Added hasEmailMemoryHeadroom using Node constrainedMemory/availableMemory
(Node >=22.22.3 already required by package.json). Admission pauses below 25%
of the container limit, capped at 512 MiB reserve: 512 MiB on a 2 GiB container.
When metrics/constraint are unavailable, prior behavior is retained. No new env,
runtime switch, DB field, CPU/RAM setting, quota or per-provider limit change.
The source step checks before acquiring its run lease; the processing tick and
each new processing item check before taking new work. In-flight operations are
not cancelled and no failures/attempts are charged merely for memory deferral.
Existing cron wakes resume work once the metric clears the threshold.

Official Node API contract checked against Node 22 documentation:
https://nodejs.org/download/release/latest-jod/docs/api/process.html
Local Node v24.13.0 has both APIs; existing typings predate availableMemory, so
a narrow optional method type preserves compatibility without dependency edits.

Verification: backend node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/email-memory-pressure.spec.ts src/email-intake/email-scanner-burst.spec.ts src/email-intake/email-scanner-ownership.spec.ts src/email-intake/email-processing.spec.ts src/email-intake/email-intake-runs.spec.ts --silent
5 suites / 59 tests passed in 52.720s. Tests explicitly mock container metrics for
threshold/recovery and verify no run lease/source reads or processing selection
under pressure. Existing ownership, batching, lease release and work-state cases
pass. Backend node node_modules/@nestjs/cli/bin/nest.js build passed (exit 0).

Limits: this is bounded new email admission, not a global memory reservation,
an AI/Chromium memory cap, guaranteed OOM prevention or task migration. Existing
in-flight jobs and other app modules can still use RAM. Sustained low available
memory keeps new email work deferred. No constrained Cloud Run/load test was
run for this new guard; resource/load calibration remains required before release.
The previously validated container predates these new source changes and is not
claimed to contain them. No production reads/writes or deployments this task.


## Final combined checkpoint — 2026-12-06

Final executable revision: 561def99 (contains 37ae8bc9 and ba4e3a1d; prior
bd60f11b and earlier fixes preserved). No executable edits after final tests/build.

From backend:

node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/email-intake.store.spec.ts src/email-intake/links/link-non-document.spec.ts src/email-intake/links/link-empty-capture.spec.ts src/email-intake/links/link-intake.spec.ts src/email-intake/email-intake-failure.spec.ts src/email-intake/email-memory-pressure.spec.ts src/email-intake/links/link-policy.spec.ts src/email-intake/email-intake-runs.spec.ts src/email-intake/email-processing.spec.ts src/email-intake/email-retry-diagnostics.spec.ts src/email-intake/email-routing-transfer.spec.ts src/email-intake/email-run-summary.spec.ts src/email-intake/links/link-browser-failure.spec.ts src/email-intake/email-scanner-burst.spec.ts src/document-ai/document-ai.worker.spec.ts src/email-intake/links/link-retained-limit.spec.ts src/document-ai/document-ai.store.spec.ts src/email-intake/email-work-failure.spec.ts --silent --json --outputFile=<local-output>/email-import-final-tests.json

PASS: 18 suites / 277 tests, zero failed/skipped/todo, 75.963s. This is one
combined run on the final executable tree, not an aggregate of earlier runs.
Includes narrow link filtering, empty capture/cleanup/limits, source store,
retry diagnostics/failure transitions, memory admission/recovery, scanner,
processing, run summary, routing transfer and AI worker/store result persistence.
node node_modules/@nestjs/cli/bin/nest.js build also passed on that same tree.
node verify-implemented-link-filter.cjs reused the local saved 340-row snapshot:
exact six historical filter candidates, zero known successful exclusions;
eight missing source URLs remain unknown. No new network or DB reads.

Full source/test diffs reviewed. git diff --check / git show --check and local
Markdown-link targets checked. Only source/tests and documentation committed;
local raw data, test outputs, node_modules and environment files excluded.
Repository-wide/Angular suites skipped: no frontend or cross-app infrastructure
change. Live MySQL/Drive/provider calls and real memory-limited Cloud Run/load
tests were not performed; no claim that all original failure causes are proven.

See [consolidated report](../../features/email-import-fixes-report.md) for final
scope, completed changes, limitations and release work still required.


## Permanent attachment failures versus transient retries — 2026-12-07

User authorized the diagnosed correction on the same branch, without production.
Acceptance: empty/over-10MiB/unsupported returned attachment content terminates
as a specific BLOCKED source, not five ATTACHMENT_RETRY attempts. Provider/network,
Drive/storage and linkage failures preserve their existing bounded retries;
owner/routing checks, leases, content dedup and paid-link replay rules unchanged.

AttachmentRejectedError carries ATTACHMENT_EMPTY / ATTACHMENT_TOO_LARGE /
ATTACHMENT_UNSUPPORTED_TYPE. EmailIntakeStorage rejects these before creating an
import/upload. Normal attachment intake catches only this typed error and uses
existing fenced finishItem; no new SQL or schema. Per-item local stages distinguish
download_attachment, store_attachment and finish_attachment even when two items
run concurrently. Safe scanner logs include internal itemId and attempt, never
Gmail message IDs, filenames, bytes, signed URLs or raw SQL. Run-level errors retain
their prior auth/access behavior. Summary messages now explain permanent reasons
in Hebrew rather than implying an automatic retry.

Backend verification (from backend):
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/attachment-rejected.spec.ts src/email-intake/email-intake-runs.spec.ts src/email-intake/email-intake.store.spec.ts src/email-intake/email-intake-failure.spec.ts src/email-intake/email-retry-diagnostics.spec.ts src/email-intake/email-run-summary.spec.ts --silent
PASS: 6 suites / 65 tests, 142.917s. Tests cover one-attempt terminal handling,
all three transient stages resuming successfully, no raw secret logging, actual
storage empty/size/type validation before uploads, and exact 10MiB dedup boundary.
node node_modules/@nestjs/cli/bin/nest.js build: exit 0, no app bootstrap.

Initial local investigation used only saved metadata/logs. Both original files
postdate the last saved OOM by about 16 minutes; ten generic warnings match the
five-attempt totals but lack item IDs and causes. Synthetic reproductions proved
the code path, not those historical files' original cause. No historical source
rows reset or reprocessed; no production connection or real provider/AI call.
Frontend validation and final delivery evidence follow below.

Frontend focused verification (from frontend):
node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --ts-config=.attachment-rejection.spec.json --include=src/app/services/email-sync-messages.spec.ts --karma-config=karma.email-document-links.conf.js --progress=false
PASS: 9 tests in ChromeHeadless 158, exit 0. Launcher reported slow teardown
(SIGKILL warning) after all tests passed; runner exited successfully. The temporary
tsconfig extends ./tsconfig.json, types jasmine/node, skipLibCheck=true, files
src/test.ts + src/polyfills.ts + src/app/services/email-sync-messages.spec.ts,
include src/**/*.d.ts; it is backed up in the local diagnostic workspace and
removed after verification. No unrelated frontend specs compiled/executed.
The worktree initially had no frontend node_modules. Initial Angular commands
failed MODULE_NOT_FOUND before execution. npm.cmd ci --no-audit --no-fund then
installed 1492 locked packages in 3m; no package or lockfile change. These initial
failures are not passing checks; final focused verification above succeeded.

Final frontend build (from frontend):
node node_modules/@angular/cli/bin/ng.js build --configuration=production --progress=false
PASS: exit 0. Existing build warnings include CSS/initial bundle size budgets,
CommonJS dependencies and unused imports; no thresholds relaxed. This cold build
followed npm ci and took about seven minutes. No further executable edits after
passing backend tests/build and frontend tests/build. Full diff reviewed;
git diff --check and changed-document local Markdown targets passed. No schema,
credentials, quotas, production, main integration, push or historical replay.


## Latest immutable image, full DB workflows and bounded load — 2026-12-07

Source d9470a8305b302234623253fb2878ebb67a5436b, clean existing feature branch.
Cloud Build e5aff65b-24f1-4217-b3b3-67079f96455b SUCCESS; full backend/agent install
and compile, AGENT_IMAGE_LOAD_OK. Immutable image:
me-west1-docker.pkg.dev/taxmyself-prod/keepintax-pdf/kt-email-fixes@sha256:dc0122d6c97806d1c73e3dd140b92132660e7a000650bdab472448691c3b0d19

Functional execution wm86c:20/20 checks,15/15 browser scenarios, real scratch DB
and DEV Firebase HTTP workflows, synthetic mail through real scanner/reader/store
with actual SQL, bounded load114HTTP/36explicitSQL reads at concurrency1/2/4.
Focused execution9pv9n on identical image:6/6 (14 prior checks skipped), six
waves4/8,228HTTP/72explicitSQL reads,12 repeated sandboxed browser downloads.
No OOM/browser crash/job failure. Standard-workload sampled peak1331.3MiB/2048;
repeat runtime65.306CPU seconds/94.370s, average0.69vCPU, not peak capacity.
Actual controlled-memory allocations608/592MiB activated admission deferral and
resumption; direct snapshot max1544.6MiB, distinct from ordinary workload peak.
100ms samples can miss short spikes; direct snapshot retained as evidence.

Cleanup independently verified: own job, SQL schema/account, Firebase IDs/object,
secrets/service account deleted; DEV Secret Manager API restored DISABLED; exact
build source object deleted and404-verified. Immutable candidate retained privately.
No application change, prod service/DB access, main integration or GitHub push.
No real suppliers/live Gmail/Drive/paid AI, frontend browser or production soak.
New full verification did not replay production data or adjust thresholds.

See [full image validation report](../../features/email-import-image-validation-2026-12-07.md)
for exact versions, test commands, scopes, counts, metrics and limitations. Existing
unit/frontend evidence remains applicable: executable tree unchanged after d9470a83.
This task changes documentation only; no unrelated test/build repetition needed.


## Controlled old/new pull-stage timing — 2026-12-07

Four complete ABBA trials on identical synthetic871messages/824attachments/340links,
real compiled scanner/storage/PDF/Chromium and scratch MySQL,1CPU/2GiB each.
Old mean 747476ms,new 439599.5ms,saved 307876.5ms (41.19%).
Both matched-source comparisons lost0previous successes,gained6. Every execution
completed successfully; fixture/content/tick hashes match; real retry waits kept.
Pull stage only,not original replay or real-provider/AI timing. Own temporary
resources deleted and independently verified; DEV API restored. No executable
change,production access,main integration or push. Documentation-only verification.
[Full protocol,commands,individual runs and caveats](../../features/email-import-ab-timing-2026-12-07.md).


## Original-content controlled timing — 2026-12-08

Read-only original 871 messages/873 binary MIME parts, exact 824 attachments/340 links.
Final valid pair old/full/2 3797636ms, new/full/1 3742066ms;
saved 55570ms (1.46%). Lost 0 retained sources; gained 5.
One worker, 1CPU/2GiB, recorded provider latency, shared HTTP capture/replay, actual
protected-PDF/store/reader/browser, isolated test Drive. No document AI or historical
OOM reconstruction. Early cancelled old/full/1 excluded after test protected-handler
gap corrected. All temporary resources removed and independently verified, including
both secret 404 checks before DEV API restore. Approved global selector estimate cap USD 1
respected; no application source/main integration/push/production writes.
[Full protocol, commands, results and limitations](../../features/email-import-real-data-timing-2026-12-08.md).


## Intake acceleration — 2026-12-08

Concurrent durable lanes isolate linked-download latency from ordinary attachments;
completion is still fenced until all admitted operations drain. Optional two-browser
capacity requires a measured >=3GiB container limit; default remains one sandboxed
browser. Final executable a04c716d: build and68 suites/747 targeted broad tests pass.
[Full measured results, exact revisions and limitations](../../features/email-import-performance.md).
Production/main/GitHub unchanged. Three prior successful live supplier links became
manual-required in the2GiB full run; this yield difference is explicitly unresolved.
