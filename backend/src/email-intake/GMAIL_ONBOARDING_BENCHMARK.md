# Gmail initial pull • offline benchmark

The default configuration completed the fixed 629-message workload in 417,898 virtual ms (37.5% below the original 668,820 ms). A 60% improvement requires 267,528 ms or less. The conservative default remains below the 60% savings target. No account quota was read or changed.

| Version | Pull (ms) | Through preparation (ms) | First committed file (ms) | Largest gap (ms) | Staging lookups |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original benchmark ebb79640e | 668820 | 668820 | 5780 | 6280 | 166 |
| Previous regular 65e72fa5a | 488690 | 488690 | 5280 | 3780 | 22 |
| Previous DEV batch 65e72fa5a | 470870 | 470870 | 4320 | 4020 | 22 |
| Previous 6a284eb41 regular and local | 433895 | 433895 | 4320 | 3769 | 20 |
| Previous 6874ee051, 6,000 units/min | 419,080 | 419,080 | 4,240 | 4,000 | 20 |
| Adaptive, 6,000 units/min | 417,898 | 417,898 | 4,240 | 5,643 | 20 |
| Adaptive, 9,000 units/min (simulated ceiling) | 284,379 | 284,379 | 4,240 | 3,957 | 14 |
| Adaptive, 9,500 units/min (simulated ceiling) | 271,431 | 271,431 | 4,240 | 3,860 | 14 |
| Adaptive, 9,700 units/min (simulated ceiling) | 264,431 | 264,431 | 4,240 | 3,420 | 14 |
| Adaptive, 10,000 units/min (simulated ceiling) | 258,493 | 258,493 | 4,240 | 4,240 | 13 |
| Adaptive, 12,000 units/min (simulated ceiling) | 233,797 | 233,797 | 4,240 | 2,640 | 12 |
| Adaptive, 6,000 units/min, date window | 418,691 | 418,691 | 4,240 | 4,825 | 20 |
| Adaptive, 6,000 units/min, partial replies | 552,500 | 552,500 | 5,160 | 4,780 | 26 |

The unchanged workload needs 629 full reads × 60, 177 downloads × 20 and 13 lists × 5, totaling 41,345 units. Even five complete 6,000-unit windows allow only 30,000 units. Changing worker counts alone cannot meet the target at that quota. At a fixed 6,000, 4/6/8 simulated slots gave identical times both before and after. The scheduler still reserves four per active run. Compared with 6874ee051, the default saves 1,182 ms but increases the maximum gap from 4,000 to 5,643 ms. With a simulated ceiling of 10,000, ramp-up takes 258,493 ms overall versus 255,337 ms previously. With one missing response per batch, the full fixture recovered 214 messages individually (54,185 units) without losing any expected document. This fault scenario consumes more calls. No real quota or billing assumption follows from these tests.

The scheduler starts at 100 units/second. Every pair of complete read results increases refill by up to 20 units/second. Refill can catch up by 2.5% while an independent rolling window enforces the configured ceiling. Partial batches reset the success streak. A throttle halves the rate (30–80 units/second), clears credit and pauses for at least 60 seconds or the longer supplied delay. After the pause, recovery needs 30 seconds and two fresh successes. The limit is per in-memory run, not a shared cross-process quota.

Each full run includes 166 imports, 71 filtered parts, 10 duplicates, one blocked empty attachment and 13 broad pages. Expected IDs, dispositions, business, owner, folder and content hashes are checked. SQL, provider calls, PDF inspection, routing decisions, Drive and preparation are simulated. The scanner runs consecutive leased steps without cron gaps. No live accounts, deployment, paid services or actual inference. The provider double returns already decoded batches. Separate tests cover multipart parsing, partial replies, missing results and inline content.

## Timing sensitivity against the supplied onboarding aggregates

The earlier 668,820 ms baseline was a synthetic control. Its single metadata
lane reads 629 messages at exactly 1,000 ms each. Those reads alone occupy
94% of the control duration. The fixture bypasses real account lookups inside
Composio tool execution, SQL and PDF costs, uses 128-byte files, and starts
the next lease immediately. Attachment work overlaps message reads. The
production aggregates give no breakdown of these costs or deployed revision.

Compare the legacy source from ebb79640e9b911ea7dedbfa132b71e42982eddda
with the default scanner at 29c6ddb8180643e0897bc8167aaf6c6a50d8fa65.
The test-only transformer reads the ten differing pre-existing runtime files
from local Git. The fixture and test dependencies are current in both runs.
It requires the historical commit locally. This is a paired source comparison,
not a replay of a known deployment. Both use four slots. The current budget
is 6,000 units per minute with no simulated 429s. All cases verify 629 IDs,
all 248 dispositions, 166 uploads, 71 filtered, 10 duplicates and one empty
attachment blocked, plus owner, business, folder and hashes for stored work.

| Scenario | Old ms | Current ms | Saved ms | Saved % | Old steps | New steps | Old idle ms | New idle ms | New batches | New single reads |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| control | 668820 | 417898 | 250922 | 37.5 | 21 | 14 | 0 | 0 | 214 | 0 |
| cron | 799300 | 494082 | 305218 | 38.2 | 21 | 13 | 130480 | 103949 | 214 | 0 |
| drive | 799300 | 492406 | 306894 | 38.4 | 21 | 13 | 86520 | 98297 | 214 | 0 |
| sameOrder | 1678014 | 955363 | 722651 | 43.1 | 42 | 24 | 375179 | 205684 | 214 | 0 |
| account | 1679293 | 1510735 | 168558 | 10.0 | 42 | 38 | 359995 | 326395 | 214 | 0 |
| request | 1678292 | 664886 | 1013406 | 60.4 | 42 | 17 | 380015 | 125992 | 214 | 0 |
| hold | 1699920 | 1028760 | 671160 | 39.5 | 40 | 23 | 345360 | 195820 | 214 | 3 |
| mixed | 1678292 | 955363 | 722929 | 43.1 | 42 | 24 | 380015 | 205574 | 214 | 0 |
| item | 1678292 | 1256585 | 421707 | 25.1 | 42 | 32 | 380015 | 299268 | 214 | 0 |

* control uses the prior fixture unchanged. cron aligns subsequent steps to
  the next 10-second tick after a 30-second admission cycle. This approximates
  one active worker without early wakeups or contention. drive adds 3,000 ms
  to each upload. The extra work overlapped other lanes in this example.
* sameOrder adds a 9,900 ms initial wait and 1,001 ms extra work per legacy
  message split into 500 ms per request and 501 ms per persisted message.
  All other calibrated scenarios retain that startup but permute the same
  IDs, spacing imports to approximate the provided five-minute counts and
  a gap around the middle. The 1,001 ms value is a calibration parameter,
  not a measured latency. Fixed delays interact with 30-second boundaries.
* request assigns all 1,001 ms to one remote call (including one batch).
  item assigns all to per-message persistence. mixed uses the same split
  as sameOrder. account adds the request penalty plus 1,001 ms to each
  cached-message authorization. In normal code new reads already verify
  the account inside the request. A cache hit still needs fresh authorization.
  A costly account lookup can therefore erase much of the gain.
* hold imposes 128 seconds of unavailability at a step boundary after 240
  scanned messages, plus 440 ms per request and 440 ms per message. This
  crosses the 120-second MIME cache lifetime. The legacy run re-read one
  message, the current run three. The test charges each re-read and still
  checks every disposition. No real outage or retry was established.

The historical mixed case took 27:58 vs 27:37 observed. Its first import
was 16.682 s vs 17 s, peak gap 145.993 s vs 144 s and counts by five-minute
window 42/49/16/14/30/15 vs 43/49/16/13/32/13. The original ordering under
similar load gave 42/45/44/35/0/0 and a 16 s gap. The calibrated ordering
was chosen using those aggregates, so the fit is not independent evidence.
The gap can occur without an outage. Multiple causes fit and lead to very
different savings. Never apply a fixed percentage to production. For a
better estimate, measure account verification, tool/batch duration, step
idle time, message persistence and imports per scanned message separately
with a controlled synthetic mailbox. Processing after pull is out of scope.

Run in backend from this experiment's revision. Use the historical transformer
only with the timing replay filter. It does not replace deployed files.

```bash
~/.local/bin/kit-pool sync
node_modules/.bin/jest --runInBand --no-cache --transform='{"^.+\\.(t|j)s$":"<rootDir>/../scripts/gmail-baseline-transform.cjs"}' --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts -t 'timing replay'
node_modules/.bin/jest --runInBand --transform='{"^.+\\.(t|j)s$":["ts-jest",{"isolatedModules":true}]}' --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts -t 'timing replay'
node_modules/.bin/jest --runInBand --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts
```

## Gradual start vs fast start under the same simulated provider

The offline learn policy starts at 6,000 units/min and steps up by 1,000 after
two consecutive complete read results, capped at 10,000. A partial result
resets the streak. On a 429 it honors the same pause as fast start (at least
60 seconds), then uses the lower of the last minute's reservations less one
maximum batch (300 units) and the last target minus 500, floored at 1,800.
A second separate throttle can lower the ceiling further. It never increases
after a refusal in that run. No between-run memory or live quota discovery.
The estimate may be too low or too high when there is concurrent traffic,
another type of limit or a different provider accounting window.

| Simulated limit | Fast start ms | Learn ms | Change vs fast start | Saved vs original 668,820 ms | Refusals fast / learn | Final learn target |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 6,000 | 628,660 | 476,735 | 24.2% shorter | 28.7% | 2 / 1 | 5,770 |
| 8,000 | 437,829 | 375,432 | 14.3% shorter | 43.9% | 1 / 1 | 7,815 |
| 10,000 | 255,337 | 260,668 | 2.1% longer | 61.0% | 0 / 0 | 10,000 |

Use the same 629 messages, four slots and independent provider below. The
41,345 accepted units and all 248 part outcomes match across all six runs.
The 6,000 case still took 58,837 ms longer than the normal 417,898 ms control.
The two lower limits imposed gaps of 64,023 and 63,954 ms respectively.
Keep the verified policy as the default. No settings or live traffic changed.

Run from backend after pool sync.

```bash
node_modules/.bin/jest --runInBand --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts src/email-intake/email-intake-runs.spec.ts --testTimeout=60000
```

## Fast start with an independently enforced provider limit

Only the synthetic benchmark opts into fast-start. The normal scanner still uses
the verified policy. The experiment starts at 10,000 units per rolling minute.
HTTP 429 halves that rate once per pause (floor 1,800). It waits 60 seconds or
the longer requested delay, then requires two minutes of active recovery and
two complete reads. Each further 500-unit step requires 30 seconds and two
complete reads, up to the initial ceiling.

| Hidden limit | HTTP 429s | Pull (ms) | Longest gap (ms) | Saved vs 668,820 ms | Change in duration vs 417,898 ms default |
| --- | ---: | ---: | ---: | ---: | ---: |
| 6,000 | 2 | 628,660 | 64,373 | 6.0% | +50.4% |
| 8,000 | 1 | 437,829 | 63,820 | 34.5% | +4.8% |
| 10,000 | 0 | 255,337 | 2,640 | 61.8% | −38.9% |

The fake provider independently sums accepted requests in the preceding 60 seconds,
rejects whole requests immediately and charges nothing for a refusal. It never tells
the controller the limit. The mock store waits for the latest retry deadline before
resuming the run. This models a single run with no competing traffic or scheduler
jitter. Actual provider windows, partial failures and retry costs may differ.
All three cases checked 629 message IDs and 248 part outcomes including owner,
business, folder and content hashes for stored imports. Each used 41,345 accepted
units. Retain the normal default pending confirmation of upstream capacity.

Run from backend after pool sync.

```bash
node_modules/.bin/jest --runInBand --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts src/email-intake/email-intake-runs.spec.ts
```

## How the initial Google scan works

* The ordinary INITIAL scanner warms its bounded MIME cache with up to five messages per proxy call. The cloud environment must match the connected account. Current account and sender checks still run. A missing or evicted entry goes through individual reads. An empty unsupported batch disables the optimization for that run. A rate limit triggers backoff. The queue retains all source identities through step boundaries. Existing diagnostic paths stay restricted.
* The frozen date query and cursor always determine coverage. After the first group, one optional has:attachment search hints which messages should go straight to full MIME. A miss alone never excludes a message. Only an unambiguous single text body can skip the full read after a metadata probe. Anything multipart, named, incomplete or ambiguous takes the full path. Header-only results live within one step and are restricted to attachment discovery. A low-yield probe disables further probes.
* The original fixture uses has:attachment as its query, while the fake list still returns every message. All 629 synthetic envelopes are multipart with no usable Content-Type header. The separate date-window case therefore makes one hint call and one unsuccessful metadata probe, then reads all messages. There is no measured saving from early filtering on this input. A separate mixed-message test verifies that three text messages avoid full reads and an inline PDF missed by the hint is recovered.
* The in-process budget counts lists (5), metadata (20), full reads (60), attachments (20) and explicit retries. Reservations are checked over a rolling 60-second window and smoothed by a token bucket. Groups of two to five target two seconds of refill. The independent synthetic client counts observed calls and asserts the rolling ceiling. Default is 6,000 units/minute. Leave GMAIL_VERIFIED_USER_UNITS_PER_MINUTE unset unless the provider project has a verified higher per-user allowance and available shared capacity. It accepts decimal integers from 6,000 through 15,000 and changes local pacing only. Throttling reduces the refill rate and honors longer numeric proxy Retry-After values. This is local to the run and process. Restart, worker migration and competing clients are outside this model. See [Gmail quotas](https://developers.google.com/workspace/gmail/api/guides/quotas).
* Four scanner slots, transaction fencing, hash-based deduplication, recovery searches, scoped staging reuse and bounded post-commit handoffs are preserved. No schema changes. The new proxy path was tested only offline.

## Adaptive verification from backend

Baseline 6874ee051 and adaptive checks, respectively.

```bash
~/.local/bin/kit-pool sync
node_modules/.bin/jest --runInBand --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts
node_modules/.bin/jest --runInBand --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts src/email-intake/{email-intake-runs,email-pipeline,email-scanner-burst}.spec.ts src/integrations/providers/{composio-gmail.provider,gmail-message-batch}.spec.ts
```

## Historical verification at 6874ee051

The final code passed 182 tests in 21 focused suites without skips. Jest issued a late-exit warning. The two changed suites passed all 17 tests under open-handle detection with no handle reported. No production build, live calls, AI, database or quota configuration changes.

```bash
~/.local/bin/kit-pool sync
node_modules/.bin/jest --runInBand --runTestsByPath src/email-intake/{gmail-onboarding-benchmark,email-intake-runs,email-intake-failure,email-pull-scheduling,email-pull-lanes,email-scanner-burst,email-scanner-ownership,email-scan-lease,email-memory-pressure,email-content-intake,email-processing-wake,email-routing.policy,attachment-rejected}.spec.ts src/integrations/providers/{gmail-initial-scan,email-message-cache,gmail-message-batch,composio-gmail.provider,connected-email.provider}.spec.ts src/integrations/services/{composio-client.service,gmail-reader-refresh,gmail-reader.service}.spec.ts
node_modules/.bin/jest --runInBand --detectOpenHandles --silent --transform='{"^.+\\.(t|j)s$":["ts-jest",{"isolatedModules":true}]}' --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts
git diff --cached --check
git show --check --oneline HEAD
```
