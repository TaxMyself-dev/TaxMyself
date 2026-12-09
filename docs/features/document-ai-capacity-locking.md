# Document AI capacity lock acquisition

## Defect and scope

The isolated lightweight-PDF six-job comparison on2026-12-09 produced one UNKNOWN
after the AI response had returned: three save attempts failed with MySQL1213 /
ER_LOCK_DEADLOCK / SQLSTATE40001. Its own-schema InnoDB graph showed two shared(S)
holders both waiting for an exclusive(X) lock on the same PRIMARY record of
document_ai_capacity. Both current statements were SELECT state_json ... FOR UPDATE.

DocumentAiStore initialized an existing capacity key with INSERT IGNORE before
locking it. The duplicate-key shared lock created an upgrade cycle when two
transactions reached the following exclusive read together.

## Change

All three document_ai_capacity initializers now use INSERT ... ON DUPLICATE KEY
UPDATE capacity_key=capacity_key: the provider-profile row and the global
admission row in both claimNext and claimCompletion. The duplicate path requests
the exclusive lock at the first statement and preserves the existing state_json.
Absent rows are still created once with NULL state. The explicit locking reads
and transaction boundaries are retained.

Concurrency ceilings, provider/token budgets, fairness state, owner/business and
attempt/lease fences are unchanged. These short transactions do not encompass
external AI calls. Existing same-answer persistence retries remain bounded;
unknown paid work is not replayed or migrated. This is a code-only SQL statement
change: no schema migration, production SQL, live database access or new runtime
environment variables are required. It removes the reproduced upgrade cycle,
not every possible cause of a MySQL deadlock in unrelated code.

## Real MySQL verification

The regression suite is document-ai-capacity-lock.mysql.spec.ts. It accepts only
explicit DOCUMENT_AI_MYSQL_LOCK_TEST_PORT=33422 and a hardcoded127.0.0.1/root/empty
password target, database document_ai_lock_test, MySQL8 with deadlock detection,
and server hostname kt-ai-lock-test. It never loads dotenv or AppModule. Fixture
tables must be absent before creation and are dropped after the suite; parallel
connections need shared fixture tables, so connection-local TEMPORARY tables
would not exercise this defect.

The disposable container uses mysql:8.0, binds only127.0.0.1:33422, has one CPU and
1GiB memory, and stores its data in tmpfs. No shared DEV or production server is
used. Container startup command:

~~~powershell
docker run --detach --name kt-ai-lock-20261209 --hostname kt-ai-lock-test --label codex.task=capacity-deadlock-20261209 --publish 127.0.0.1:33422:3306 --tmpfs /var/lib/mysql:rw,size=512m --memory=1g --cpus=1 -e MYSQL_ALLOW_EMPTY_PASSWORD=yes -e MYSQL_DATABASE=document_ai_lock_test mysql:8.0 --innodb-buffer-pool-size=64M --innodb-redo-log-capacity=32M
$env:DOCUMENT_AI_MYSQL_LOCK_TEST_PORT='33422'
npx jest --runInBand --runTestsByPath src/document-ai/document-ai-capacity-lock.mysql.spec.ts
~~~

Check the name/port are free before starting. Do not remove an existing container
or database to make this command work.

Coverage:

- Deterministic negative control: two old INSERT IGNORE transactions synchronize
 after acquiring shared locks; exactly one receives1213 and one commits.
- Fixed real store: five batches each at4/6/12 simultaneous result saves (110
 saves), with complete persisted results and exact token refunds, no lost state.
- Same-result acknowledgement recovery refunds once; a stale attempt remains
 fenced and cannot overwrite the saved/current job.
- An absent profile is initialized once under contention.
- Parallel READY and RESULT_SAVED admission each preserve the six-job global
 ceiling without duplicate claims.
- Six real DocumentAiWorker instances synchronize synthetic provider replies;
 all complete, each provider is called once, each result is saved once, and no
 failure callback runs. This exercises actual transactions rather than a
 serialized database mock. No real AI or file/Drive calls are made.

The initial test fixture used an incorrect expired/idle-lease setup for saved
work and asserted a message fragment instead of AnalysisResultFenceError. Those
fixtures were corrected to match the existing contracts; production behavior was
not changed to accommodate them. The focused real-MySQL suite passed10/10.
Final broader run: 19 suites/329 tests passed, 1 suite/12 tests skipped. The skipped suite is the unrelated opt-in exact Drive-ID MySQL test (its33421 flag was not enabled). The10 capacity-lock MySQL tests ran and passed inside the broader checkpoint as well.

Final commands from backend:

~~~powershell
npm run build
$env:DOCUMENT_AI_MYSQL_LOCK_TEST_PORT='33422'
npx jest --runInBand --silent --json --outputFile=<private-evidence>/capacity-lock-final-tests.json src/document-ai src/email-intake/document-retry
~~~

The final serial build passed. An earlier parallel build was deliberately stopped
while local compilers competed for memory; it was not reported as a pass.
Lint: zero errors on both changed source/test files; the store retains its existing
unused AnalysisState import warning (also present in HEAD), and the new test has
zero warnings. Initial checkout CRLF noise was normalized without changing emitted
JavaScript; a final assertion/line-wrap cleanup likewise emitted identical JS after
standard newline normalization. The final lint helper retained every configured
rule and verified no enabled rule requires parser type information before avoiding
a redundant TypeScript program build. No business checks or thresholds were relaxed.

Disposable MySQL version:8.0.46, REPEATABLE-READ. After verification, its exact
container identity/label and tmpfs mount were checked, the container/data removed,
and loopback33422 verified closed. Docker Desktop was retained because6 other
containers were running; none were stopped or removed. No DEV/production database,
mailbox, Cloud Run service, provider credential or paid AI call was used. No schema
application, main integration, push or deployment occurred.

Private evidence: output/capacity-lock-mysql-tests.json,
capacity-lock-final-tests.json, capacity-lock-lint.json,
capacity-lock-lint-final.json and capacity-lock-cleanup.json in the task workspace.
The production SQL change consists only of the three reviewed lock initializers.
The paid4/6 full-pipeline benchmark has not been repeated after this fix.

## Related evidence

See [the lightweight-PDF4/6 comparison](email-import-light-pdf-ai-concurrency-2026-12-09.md)
and [same-response save retries](document-ai-result-save-retry.md). Their timing
and failure results predate this fix. No full paid4/6 benchmark or production
rollout is claimed by the local MySQL regression.
