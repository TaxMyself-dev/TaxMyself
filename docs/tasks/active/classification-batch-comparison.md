# Batch-size comparison: task6

Base555d5cea6be5f0654c31146e5ab99e5b63132b82; isolated codex/classification-start.
Scope: one explicitly requested DEV owner, read-only comparison of18/54/all on72
identical unique transaction rows plus6 separate diagnostic rows. No production
batch limits, model prompts, validators, database schema or financial records changed.

Local preparation complete:219 eligible expenses in2026-10-01..2026-12-13;
selected72 rows,70 merchants,4 sources,48 business-account and24 home-account rows.
Approved business profile exists. Local snapshot private/ignored and review CSV in
chat deliverables; no real owner address or financial payload committed to Git.

Transport plan: original bulk instructions/schema/row validators and quota/cost
metering; same model/profile/map/catalog and concurrency3, diagnostic-only maximum
output8192 per18-row capacity unit (54:24576;72:32768),180s request timeout,200000
input character ceiling. Production18/18000/8192/60s limits unchanged. No retries,
no truncation, no fallback to smaller calls to turn failures into passes. Larger
limits are experimental capacity settings, not relaxed classification criteria.

Verification:node --test scripts/lib/batch-comparison-lib.test.cjs:2 passed;
node --check comparison CLI/context helper:passed. Real --local run:exit0,
modelCalls0,application hash unchanged. App source unchanged;reuse prior builds.

BLOCKED:automatic approval review rejected --prepare because sending this real
owner's financial/profile payload to https://api.openai.com/v1/responses requires
explicit payload+destination authorization. No external model calls occurred.
Local-only sampling was then completed as a safe alternative,not a bypass.
Next requires explicit user approval before one map call,one6-row diagnostic and
seven comparison requests (four18,two54/18,one72);at most9 model calls if diagnostic
passes. Reference agreement must be labeled agreement,not ground-truth accuracy;
semantic review of disagreements/overconfident decisions remains required.

Commands after approval (from backend):
node scripts/compare-classification-batches.cjs --prepare ../.test-tmp/batch-local-<timestamp>.json
node scripts/compare-classification-batches.cjs --diagnostic ../.test-tmp/batch-sample-<timestamp>.json
node scripts/compare-classification-batches.cjs --run ../.test-tmp/batch-sample-<timestamp>.json
Status:locally prepared;model comparison not executed and no quality/time results yet.
