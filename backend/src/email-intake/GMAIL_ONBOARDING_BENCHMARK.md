# Gmail initial pull • offline benchmark

The default configuration completed the fixed 629-message workload in 419,080 virtual ms (37.3% below the original 668,820 ms). A 60% improvement requires 267,528 ms or less. The 10,000-unit scenario crosses that threshold only with a higher simulated allowance. No account quota was read or changed.

| Version | Pull (ms) | Through preparation (ms) | First committed file (ms) | Largest gap (ms) | Staging lookups |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original benchmark ebb79640e | 668820 | 668820 | 5780 | 6280 | 166 |
| Previous regular 65e72fa5a | 488690 | 488690 | 5280 | 3780 | 22 |
| Previous DEV batch 65e72fa5a | 470870 | 470870 | 4320 | 4020 | 22 |
| Previous 6a284eb41 regular and local | 433895 | 433895 | 4320 | 3769 | 20 |
| Current, 6,000 units/min, 4, 6 or 8 slots | 419080 | 419080 | 4240 | 4000 | 20 |
| Current, 6,000 units/min, date window | 419820 | 419820 | 4240 | 3900 | 20 |
| Simulated 9,000 units/min | 282888 | 282888 | 4320 | 3860 | 14 |
| Simulated 9,500 units/min | 269700 | 269700 | 4320 | 2640 | 12 |
| Simulated 10,000 units/min | 255337 | 255337 | 4320 | 2640 | 12 |
| Simulated 12,000 units/min | 224880 | 224880 | 4320 | 2580 | 12 |

The unchanged workload needs 629 full reads × 60, 177 downloads × 20 and 13 lists × 5, totaling 41,345 units. Even five complete 6,000-unit windows allow only 30,000 units. Changing worker counts alone cannot meet the target at that quota. At a fixed 6,000, 4/6/8 simulated slots gave identical times both before and after. The scheduler still reserves four per active run. With the smaller default batches, proxy requests rose from 126 to 214 and the longest gap grew by 231 ms. Partial-response recovery on 50 messages took 46,140 ms versus 42,658 ms previously, with 17 individual recoveries instead of 10. The fixture drops one result per group. The higher allowance measurements use four slots and 126 batches.

Each full run includes 166 imports, 71 filtered parts, 10 duplicates, one blocked empty attachment and 13 broad pages. Expected IDs, dispositions, business, owner, folder and content hashes are checked. SQL, provider calls, PDF inspection, routing decisions, Drive and preparation are simulated. The scanner runs consecutive leased steps without cron gaps. No live accounts, deployment, paid services or actual inference. The provider double returns already decoded batches. Separate tests cover multipart parsing, partial replies, missing results and inline content.

## How the initial Google scan works

* The ordinary INITIAL scanner warms its bounded MIME cache with up to five messages per proxy call. The cloud environment must match the connected account. Current account and sender checks still run. A missing or evicted entry goes through individual reads. An empty unsupported batch disables the optimization for that run. A rate limit triggers backoff. The queue retains all source identities through step boundaries. Existing diagnostic paths stay restricted.
* The frozen date query and cursor always determine coverage. After the first group, one optional has:attachment search hints which messages should go straight to full MIME. A miss alone never excludes a message. Only an unambiguous single text body can skip the full read after a metadata probe. Anything multipart, named, incomplete or ambiguous takes the full path. Header-only results live within one step and are restricted to attachment discovery. A low-yield probe disables further probes.
* The original fixture uses has:attachment as its query, while the fake list still returns every message. All 629 synthetic envelopes are multipart with no usable Content-Type header. The separate date-window case therefore makes one hint call and one unsuccessful metadata probe, then reads all messages. There is no measured saving from early filtering on this input. A separate mixed-message test verifies that three text messages avoid full reads and an inline PDF missed by the hint is recovered.
* The in-process budget counts lists (5), metadata (20), full reads (60), attachments (20) and explicit retries. Reservations are checked over a rolling 60-second window and smoothed by a token bucket. Groups of two to five target two seconds of refill. The independent synthetic client counts observed calls and asserts the rolling ceiling. Default is 6,000 units/minute. Leave GMAIL_VERIFIED_USER_UNITS_PER_MINUTE unset unless the provider project has a verified higher per-user allowance and available shared capacity. It accepts decimal integers from 6,000 through 15,000 and changes local pacing only. Throttling reduces the refill rate and honors longer numeric proxy Retry-After values. This is local to the run and process. Restart, worker migration and competing clients are outside this model. See [Gmail quotas](https://developers.google.com/workspace/gmail/api/guides/quotas).
* Four scanner slots, transaction fencing, hash-based deduplication, recovery searches, scoped staging reuse and bounded post-commit handoffs are preserved. No schema changes. The new proxy path was tested only offline.

## Verification from backend

The final code passed 182 tests in 21 focused suites without skips. Jest issued a late-exit warning. The two changed suites passed all 17 tests under open-handle detection with no handle reported. No production build, live calls, AI, database or quota configuration changes.

```bash
~/.local/bin/kit-pool sync
node_modules/.bin/jest --runInBand --runTestsByPath src/email-intake/{gmail-onboarding-benchmark,email-intake-runs,email-intake-failure,email-pull-scheduling,email-pull-lanes,email-scanner-burst,email-scanner-ownership,email-scan-lease,email-memory-pressure,email-content-intake,email-processing-wake,email-routing.policy,attachment-rejected}.spec.ts src/integrations/providers/{gmail-initial-scan,email-message-cache,gmail-message-batch,composio-gmail.provider,connected-email.provider}.spec.ts src/integrations/services/{composio-client.service,gmail-reader-refresh,gmail-reader.service}.spec.ts
node_modules/.bin/jest --runInBand --detectOpenHandles --silent --transform='{"^.+\\.(t|j)s$":["ts-jest",{"isolatedModules":true}]}' --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts
git diff --cached --check
git show --check --oneline HEAD
```
