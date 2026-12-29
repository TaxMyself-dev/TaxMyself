# Gmail initial pull • offline benchmark

On the original 629-message fixture, the regular path took 433,895 virtual ms, down 11.2% from the previous implementation and 35.1% from the original. The 60% target is 267,528 ms. No inference about real mailbox duration follows from this simulation.

| Version | Pull (ms) | Through preparation (ms) | First committed file (ms) | Largest gap (ms) | Staging lookups |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original benchmark ebb79640e | 668820 | 668820 | 5780 | 6280 | 166 |
| Previous regular 65e72fa5a | 488690 | 488690 | 5280 | 3780 | 22 |
| Previous DEV batch 65e72fa5a | 470870 | 470870 | 4320 | 4020 | 22 |
| Current regular and local | 433895 | 433895 | 4320 | 3769 | 20 |
| Current, date-window query on same messages | 434579 | 434579 | 4320 | 3769 | 20 |

Each full run includes 166 imports, 71 filtered parts, 10 duplicates, one blocked empty attachment and 13 broad pages. Expected IDs, dispositions, business, owner, folder and content hashes are checked. SQL, provider calls, PDF inspection, routing decisions, Drive and preparation are simulated. The scanner runs consecutive leased steps without cron gaps. No live accounts, deployment, paid services or actual inference. The provider double returns already decoded batches. Separate tests cover multipart parsing, partial replies, missing results and inline content.

## How the initial Google scan works

* The ordinary INITIAL scanner warms its bounded MIME cache with up to five messages per proxy call. The cloud environment must match the connected account. Current account and sender checks still run. A missing or evicted entry goes through individual reads. An empty unsupported batch disables the optimization for that run. A rate limit triggers backoff. The queue retains all source identities through step boundaries. Existing diagnostic paths stay restricted.
* The frozen date query and cursor always determine coverage. After the first group, one optional has:attachment search hints which messages should go straight to full MIME. A miss alone never excludes a message. Only an unambiguous single text body can skip the full read after a metadata probe. Anything multipart, named, incomplete or ambiguous takes the full path. Header-only results live within one step and are restricted to attachment discovery. A low-yield probe disables further probes.
* The original fixture uses has:attachment as its query, while the fake list still returns every message. All 629 synthetic envelopes are multipart with no usable Content-Type header. The separate date-window case therefore makes one hint call and one unsuccessful metadata probe, then reads all messages. There is no measured saving from early filtering on this input. A separate mixed-message test verifies that three text messages avoid full reads and an inline PDF missed by the hint is recovered.
* The in-process budget counts lists (5), metadata (20), full reads (60), attachments (20) and explicit retries. A burst of 300 units and refill at 95 units/s target 6,000 units/minute. Throttling reduces the refill rate and honors longer numeric proxy Retry-After values. This is local to the run and process. Restart, worker migration and competing clients are outside this model. See [Gmail quotas](https://developers.google.com/workspace/gmail/api/guides/quotas).
* Four scanner slots, transaction fencing, hash-based deduplication, recovery searches, scoped staging reuse and bounded post-commit handoffs are preserved. No schema changes. The new proxy path was tested only offline.

## Verification from backend

The earlier 23-suite run passed 238 of 239 tests. One local benchmark case hit the wall-clock timeout under memory pressure. The affected benchmark and provider cases were rerun after correcting the first-file delay in the additional date-window case. All 28 final focused tests passed. Jest warned of a late exit. The open-handle diagnostic rerun passed all 28 and reported no handles. No thresholds changed. Evidence from the other suites is from the intermediate revision. No production build or live checks.

```bash
~/.local/bin/kit-pool sync
node_modules/.bin/jest --runInBand --detectOpenHandles --runTestsByPath src/email-intake/{gmail-onboarding-benchmark,email-intake-runs,email-intake.store,email-intake-failure,email-processing-wake,email-processing,email-pull-scheduling,email-pull-lanes,email-content-intake,email-scan-lease,email-scanner-burst,email-scanner-ownership,email-memory-pressure,attachment-rejected,email-routing.policy}.spec.ts src/integrations/providers/{gmail-initial-scan,email-message-cache,gmail-message-batch,composio-gmail.provider,connected-email.provider}.spec.ts src/integrations/services/{composio-client.service,gmail-reader-refresh,gmail-reader.service}.spec.ts
node_modules/.bin/jest --runInBand --silent=false --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/{gmail-initial-scan,composio-gmail.provider,email-message-cache}.spec.ts
node_modules/.bin/jest --runInBand --detectOpenHandles --silent --transform='{"^.+\\.(t|j)s$":["ts-jest",{"isolatedModules":true}]}' --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/{gmail-initial-scan,composio-gmail.provider,email-message-cache}.spec.ts
```
