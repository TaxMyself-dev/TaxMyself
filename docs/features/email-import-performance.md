# Email import performance — 2026-12-08

סיכום: הושלם מימוש ההאצה בענף הפיצ׳ר ועברו 747 בדיקות. במדידה המלאה
על נתוני המקור התקבלו 24:35 דקות על 2GiB ו־21:05 על 3GiB, עם CPU יחיד.
יעד 10–15 דקות לכל המשיכה עדיין לא הושג. המצורפים הרגילים נשמרו בהצלחה
ללא אובדן הצלחות; תוצאות כמה קישורים השתנו בין הריצות ודורשות המשך בירור.
שירות הפרוד, main ו־GitHub לא עודכנו. ניקוי כל משאבי הבדיקה הפעילים אומת. עותקי שחזור באחסון ממתינים למחיקה האוטומטית של גוגל.

## Scope and delivery

All changes remain on codex/email-import-fixes. Production, main and GitHub were
not updated. This work optimizes intake; downstream document analysis/routing is
outside the timing experiment. No schema migration is required.

## Implementation

- 6ccf00b1: bounded Gmail MIME reuse (120s, 64 entries, 16MiB, max 1MiB per
  entry), cloned results, concurrent read coalescing. Every caller still checks
  current account ownership, local integration state and sender rules. One fresh
  MIME read only for attachment NOT_FOUND; no authorization-result cache.
- 78511790: aggregated provider/ownership latency; 53f3f438: bounded concurrency,
  ordinary-first work and 60s single-slot rate-limit backoff.
- a2b2d03e: continuously refilled bounded slots. 609ac576: serialize active
  identical content per owner/final business/hash and reuse completed storage;
  SQL ownership/recovery remains authoritative across processes.
- 301400fa: concurrent durable metadata/attachment/link lanes under one scanner
  lease. Two metadata slots at cap >=5, one otherwise; link slots reserved while
  ordinary files continue. At most 100 sources admitted per step, 30s admission
  window, memory/failure stops admission; every admitted operation drains.
  Metadata paging is serialized, stale source selections cannot start twice.
  A 30s heartbeat renews only the scanner's own unexpired lease. Lost renewal
  stops admission. Completion is atomically fenced against another live scanner
  and pending sources; public status cannot finish while admitted links run.
- 7e6e7ff1: preserve the precise metadata failure stage.
- a04c716d: keep an idle metadata sibling available across page boundaries;
  optional 9–12 intake slots and two isolated browsers only when Node reports
  a container limit >=3GiB. Sandbox, per-attempt directories and cleanup retained.

## Configuration

| Variable | Default | Allowed behavior |
|---|---:|---|
| EMAIL_SCAN_CONCURRENCY | 4 | 1–12; requests >8 capped at8 below3GiB or unknown limit; invalid =>4 |
| EMAIL_LINK_BROWSER_CONCURRENCY | 1 | 2 only at>=3GiB; otherwise1 |

At 1–2 intake slots or rate-limit backoff the serial fallback is retained. With
files present, link work reserves one slot, or two in the optional profile. With
no metadata/files left, up to two links run; browser launches remain separately
limited. Application defaults were not raised by this experiment.

## Verification

Final executable revision a04c716d977da574f298bbc9eefc7a8d86ff211a:

- npm run build: PASS.
- Focused capacity/lane/run/scheduling/browser tests: 5 suites,43 tests PASS.
- npx --no-install jest --runInBand 'email-intake|integrations|document-import|protected-pdf'
  --json --outputFile=.../pull-extended-all-tests.json: 68 suites,747 tests PASS.
- Prior 7e6e7ff1 broad run: 67 suites,742 tests PASS. This is separate evidence,
  not the final-revision test count.

Security/recovery coverage includes fresh authorization on cache reuse,
NOT_FOUND-only refresh, sibling failure drain, source uniqueness, paging,
lease renewal/loss, completion fencing, and browser slot cleanup/sandbox flags.
Private harness tests also verify exact HTTP artifact hashes, cross-platform
gzip decoding, denied out-of-folder Drive writes and exact-prompt selector replay
with original latency, bounded novel-prompt fallback and no unknown-outcome replay.

## Timing protocol and limits

Original big pull:871 MIME messages,824 attachment sources and340 link sources;
all1164 source keys checked at completion. Original archive SHA256
993c6074624df88d201e7de836287f84d1bac74b5775d6d4fb023f0553af6bf4.
Dataset hash8f1c123a96713bd66df11ab228668d0cac357149a380152b168e8cd6ad8efb9f.
Original bytes/hashes and recorded Gmail tool latency were replayed through the
actual compiled Gmail provider/reader/scanner/store/PDF code in isolated MySQL.
Account lookup latency was simulated5ms; this is not a live Gmail integration or
a reconstruction of historical load. One fake business, empty run ledger.

Full performance runs use actual GoogleDriveService into a uniquely marked child
of verified KeepInTax-Clients-Dev, with actual original bytes and post-clock
size/MD5 verification. Files are deleted and404-verified between profiles. First
HTTP responses share the frozen270-response archive; browser resources remain
live, so supplier results may vary. No document analysis or full application
request load. Memory is100ms cgroup sampling across Node/browser/parser/tmp files;
CPU comes from CloudMonitoring mean distributions, not instantaneous peaks.

The additional approved selector cap is conservativelyUSD1 across all current
pilots/full profiles, on top of priorUSD1 authorization. Atomic persistent budget
is never reset. Repeat resource profiles replay exact prompt decisions and their
original model latency; unseen prompts may use only the remaining approved cap.

## Results

Ordinary-only diagnostic sample (39 messages,133 attachments,43 equally deferred
links, synthetic5ms Drive): baseline351349ms (5:51.349) versus609ac576
125315ms (2:05.315),64.33% reduction. Outcomes unchanged. This is not the full
live-Drive/all-links comparison.

The 7e6e7ff1 live-Drive pilot (176 sources) took266118ms (4:26.118),121 verified
uploads, peak1516.51MiB and mean CPU48.55% over the whole job. It includes links
and real Drive, unlike the earlier diagnostic sample.

Full 7e6e7ff1 /1CPU/2GiB/8slots/one browser:1475145ms (24:35.145).
Ordinary attachment completion990165ms (16:30.165). Peak1617.66MiB, measured-window
CPU mean51.60%, max reported60s distribution mean67.13%.636 actual uploads verified;
854 sources imported/reused, all1164 source keys present. No lost ordinary success
versus prior new/full/1. Three prior successful links became MANUAL_REQUIRED and
two others newly succeeded; this live-browser/selector difference is unresolved,
so this run is not evidence of identical linked-document yield. Zero global
selector budget blocks; two sources reached the unchanged per-link model cap.
Public completion fencing was exercised with two links still active.

Full a04c716d /1CPU/3GiB/12slots/two browsers:1265065ms (21:05.065).
Ordinary attachment completion864671ms (14:24.671). Peak1994.58MiB, measured-window
CPU mean56.66%, max reported60s distribution mean70.74%.636 uploads size/MD5-verified;
855 sources imported/reused, same1164 source keys. No lost ordinary success.
Compared with the2GiB run,3 linked successes became manual-required and4 other
links succeeded.69 shared successful linked URL hashes had identical file bytes.
This does not establish identical linked-document yield or the cause of changes.
106 selector decisions reused exact prior prompt fingerprints and original model
latency; only2 unseen prompts called the actual selector. Global budget blocks0,
recording failures0, document analysis calls0. Completion fencing exercised.

| Full profile | Ordinary attachments | All sources | Peak cgroup memory | Mean CPU |
|---|---:|---:|---:|---:|
| 1CPU /2GiB /8slots /1browser /7e6e7ff1 |16:30.165|24:35.145|1617.66MiB|51.60%|
| 1CPU /3GiB /12slots /2browsers /a04c716d |14:24.671|21:05.065|1994.58MiB|56.66%|

Observed reduction210080ms (3:30.080),14.24%. This comparison changes both the
resource profile and the metadata-page sibling fix, and live supplier resources
remain variable. It is not a pure measurement of the effect of an extra1GiB.
The10–15minute all-source target was not achieved. Ordinary files alone reached
14:24; links added another6:40 to final completion. No early success was published.

Paid budget evidence:774000microUSD conservatively reserved across this pilot and
both full profiles, below the additional approved1USD cap; prior reservation654000
microUSD remains separate. This is a reserve/upper estimate, not a bill. Recorded
decisions contain prompt hashes/choice/latency, no raw DOM or document analysis.

## Cleanup status — verified after reauthentication

All active temporary resources are absent. Own CloudRun job and dedicated service
account independently404-verified; scratch MySQL schema and its SQL user verified
absent; private fixture bucket and active contents absent. DB, selector and Drive
temporary secrets were deleted and404-verified before restoring the DEV
SecretManager API to its original DISABLED state. No production service/config/data,
local main or remote branch was changed.

Drive:636 final-run files plus3 child folders and marked QA root deleted (640
objects), all404-verified. Earlier121 pilot and636 first-full files were deleted
and404-verified between profiles. Five CloudBuild source objects are absent at
their exact generations. Candidate container images and private local evidence
are retained as delivery artifacts, not running test resources.

Storage deletion is not yet irreversible: an additional API audit found Google's
7-day soft-delete policy. The deleted fixture bucket is retained until
2026-12-15T11:19:34.367Z (15December2026,13:19:34 Asia/Jerusalem). Five deleted build
source archives are retained until15December12:15–12:48 Asia/Jerusalem. These are
recoverable storage copies, not active buckets/objects/jobs. Their permanent
deletion is scheduled by Google; no earlier forced purge is supported during
the retention period. No bucket was restored and no shared storage policy changed.
[Google's soft-deleted bucket behavior](https://docs.cloud.google.com/storage/docs/use-soft-deleted-buckets).

Private final-cleanup-audit.json joins the independent API/SQL/Drive and soft-delete
evidence. Therefore active cleanup is complete; permanent storage erasure remains
pending the provider retention deadlines above. The separate step/cron-gap audit
was interrupted by pagination/authentication before cleanup; no quantitative claim
of avoidable cadence time is made.

## Interpretation

The current2GiB profile does not meet10–15minutes. No exact speedup against the
historical two-hour run is claimed: original Drive latency, provider authorization,
load/OOM state and downstream AI were not reconstructed. Earlier controlled
63:18 versus62:22 results used different code and synthetic Drive; they must not
be treated as a matched live-Drive baseline for these runs.

## Remaining work and measurement cautions

Both full profiles completed without an OOM, but increasing memory/slots alone did
not establish the target. There are still1348 actual provider-message reads for
871 messages in the3GiB run; the bounded cache evicted1223 entries. The memory
bound should not be removed indiscriminately. Measure attachment-aware scheduling
or bounded handoff reuse before changing cache retention.

Links still use at most two whole-path consumers, including provider reads,
HTTP/browser waits and storage. Only browser launches need the browser memory
slots. A next bounded experiment could separate these I/O stages and permit more
link I/O while keeping two browsers, the total intake cap, durable leases and
completion fencing. It has not been implemented or timed in this delivery.

Do not infer that all parallelism helps equally. Attachment storage phase sums
rose2688937ms ->3752760ms despite shorter elapsed time; metadata persist sums
66673ms ->187547ms. These overlapping sums include more than Drive alone, so
SQL/pool/network/CPU contention is not individually proven. The QA MySQL pool
was fixed at8 connections in both profiles. Add separate Drive/SQL/pool-wait
timing and use a production-equivalent bounded pool before selecting higher
limits. Cron/run-selection overhead was not assumed to be freely removable.

Three setup-only failed trials (missing archive checksum twice; cross-platform
gzip probe once) are excluded: no sources processed or selector spend. The gzip
probe now validates exact decoded bytes while the real archive remains SHA-gated.
All these failures are QA harness setup issues, not application regressions.

## Image provenance

2GiB image:sha256:efef332ad97ec5585d677f3e9828622ae5023b511b80ee6afb015e9750f1d242.
3GiB image:sha256:b4c8a0a89cc94ecf185af05ea17c4c6b6b6a1460a35427bd66aca927826ce2bc.
Both overlay the compiled backend on the verified Alpine/Chromium base
sha256:dc0122d6c97806d1c73e3dd140b92132660e7a000650bdab472448691c3b0d19.
No package/dependency/OS/entrypoint change. Immutable source manifests and private
trial/budget/checksum evidence remain in the local diagnostic workspace.


## Combined intake and actual document analysis — follow-up

A matched39-message sample ran on1CPU/2GiB with analysis cap4 and6. Cap4 was
right-censored at20minutes; cap6 ended14:30 with an UNKNOWN job and two additional
PDF limit blocks whose hashes had completed under4. Timing alone does not justify
raising production concurrency. [Protocol, metrics, failures and cleanup](email-import-ai-concurrency-2026-12-08.md).
