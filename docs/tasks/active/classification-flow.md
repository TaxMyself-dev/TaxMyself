# Initial classification persisted flow: task5

App base285cda5e816d2665f006fb8249b87e759b3722d7; branch codex/classification-start.
Scope: actual registered DEV demo from approved profile/assigned sources through
map preparation, canonical dispatcher, model, guarded SYSTEM/ONE_TIME persistence,
result read and idempotence. Service-level functional acceptance, not Firebase,
OAuth or browser end-to-end verification. No reset, requeue, profile/account edits,
expense approval, journal posting or schema change.

Tool: node backend/scripts/verify-initial-classification-flow.cjs --inspect|--run exempt|licensed
Run from backend: node scripts/verify-initial-classification-flow.cjs --inspect licensed
then --run licensed, only with explicit DEV demo enablement and existing pending
fixture rows. Requires exact persisted synthetic identity/capability, owner/AI and
banking permissions, complete profile/source assignments, no permanent rules, at
most20 fixture cache rows. Inspect rejects writes. Run backs up privately before
activation, admits through the existing advisory lock and limits writes to own
classification/cache/items/preferences and normal AI cost metadata. Originally-off
standing consent is restored on exit via an independent connection and exact
version CAS. No application/bootstrap/scheduler root; synchronize/migrations off.

Evidence:
- Syntax check and3 query-guard/consent-recovery tests passed.
- Both demo inspections read-only; exempt already processed, licensed initially18 pending.
- Initial zero-wait attempt failed before writes/model:shared worker busy.
- Next18-row attempt acquired the lock but failed on PROTOCOL_CONNECTION_LOST;
  map1/bulk1 calls, no own prepare/save reached. Cost event remained pending;
  usage was not invented. A different existing worker then saved6 classifications
  and left5 questions/7 pending. Those6 are not evidence for this feature revision.
- Restored original disabled setting, retained classifications/questions. Both
  default/10s-keepalive SELECT-only connections survived65s idle; no deterministic
  cause proved and no app connection setting changed.
- Final affected-case run on7 remaining rows passed on unchanged app source:
  5 new saves,2 questions,0 pending/blocked/failed. Previous6 classifications and
  financial/document/source/profile/rule data unchanged; cache mirrors matched.
  Duplicate start produced one worker; repeated start changed nothing and made no
  new model call. Consent restored to disabled/version15.
- SELECT-only postcheck:previous5 questions unchanged; displayed rows exclude
  private/unrecognized categories. Overall11 classified/7 waiting is a mixed-worker
  total, not a clean18-row passing run on this feature.

Final7-row timings:prewarm12.147s;dispatch through persistence42.212s;
model-method15.615s;prepare3.713s;persist14.978s;repeat0.249s. Nested spans include
DB/freshness/cost work. CLI wall61.17s includes inspect/backup/postchecks; not browser
latency and not comparable to the earlier18-row read-only baseline.

App/frontend source unchanged; reuse task4 Nest and task3 frontend evidence.
Only CLI tooling/docs added; no reassurance build/model replay. Full logs, revision
and private before-snapshots are in the chat deliverables/classification-flow-verification.md.
Status: bounded service-level save flow verified; stopped before18/54/all comparison.
Known limits:the first18-row network failure remains recorded;one AI cost settlement
is still pending;no full clean18-row or browser verification is claimed.
