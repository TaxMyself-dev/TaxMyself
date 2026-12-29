# Gmail initial pull • offline benchmark

The scanner applies the faster path to Google INITIAL runs, including an initial import started outside onboarding. MANUAL and NIGHTLY scans retain their scheduling. The regular scanner shares its existing four slots between up to two message readers and attachment workers. Four pending files at the start of a step favor file work. Starts of parallel full reads are spaced 750 ms within a step. This is pacing, not a distributed quota guarantee.

The local DEV proxy can warm the existing MIME cache in small batches only with LOCAL_EMAIL_JOBS=true, COMPOSIO_ENVIRONMENT=dev and a non-production runtime. Every message still uses the authorized reader. Missing entries fall back to individual reads. Throttling, authentication and configuration failures propagate. The production proxy gate remains closed.

Folder lookups are shared only within a leased step by owner, business and parent. Existing uploads and retries bypass the cache. Recovery searches, hash checks and source commits are still required. After commit, the scanner overlaps at most four immediate preparation handoffs per process. The database remains the recovery queue. The analysis policy is unchanged.

## Reproduction

Run in backend with local dependencies. No app startup, credentials or external services are needed. The first benchmark commit is ebb79640e9b911ea7dedbfa132b71e42982eddda on base b1350d9995f7fcb1df504548c8ab73390b970562.

```bash
node_modules/.bin/jest --runInBand --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts
```

The virtual clock covers consecutive leased scanner steps, without cron gaps. A fixed 629-message fixture generates 248 MIME parts across two synthetic businesses. Each part's status is checked against an independent expectation. Imported and duplicate references are checked for owner, business, staging folder and content hash. The expected empty attachment generates a warning. The 50-message partial-batch case deliberately omits a message per group.

The real reader, cache, intake storage, scanner and post-commit notification use synthetic SQL responses, routing decisions, PDF inspection, provider calls, Drive operations and preparation delays. No real AI inference, quota enforcement, competing mailboxes or crash recovery is timed. The measured savings apply only to this deterministic workload. Faster services can be limited by the read pacing.

## Results in virtual milliseconds

| Mode | Pull | Through preparation | First upload committed | Largest gap | Folder lookups |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline | 668820 | 668820 | 5780 | 6280 | 166 |
| Regular initial Gmail | 488690 | 488690 | 5280 | 3780 | 22 |
| Local DEV, groups of five | 470870 | 470870 | 4320 | 4020 | 22 |

Groups of 20 and 8 yielded gaps of 10580 and 7080 ms respectively. Five was chosen to keep delivery more even. All full runs produced 166 imports, 71 filtered parts, 10 duplicates and one blocked part.

Focused verification on the final implementation passed 198 tests in 20 suites. No open handles were reported by the diagnostic run. The earlier eight-message run had a delayed Jest exit. No application build, live calls, schema changes, deployment or main integration.

```bash
~/.local/bin/kit-pool sync
node_modules/.bin/jest --runInBand --detectOpenHandles --runTestsByPath src/email-intake/{gmail-onboarding-benchmark,email-intake-runs,email-intake.store,email-intake-failure,email-processing-wake,email-processing,email-pull-scheduling,email-pull-lanes,email-content-intake,email-scan-lease,email-scanner-burst,email-scanner-ownership,email-memory-pressure,attachment-rejected,email-routing.policy}.spec.ts src/integrations/providers/{email-message-cache,gmail-message-batch,composio-gmail.provider,connected-email.provider}.spec.ts src/integrations/services/gmail-reader.service.spec.ts
```
