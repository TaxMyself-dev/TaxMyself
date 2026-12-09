# AI cost analytics local main integration

User explicitly authorized local main integration on 2026-11-30. No push,
deployment, production access or database/schema write is part of this action.

## Candidate and acceptance

- Feature tip before integration: 8331deaea42b9c02f82f6d82a3f76e3c753480af.
- Local main base: e0955df381833b2e320d1ede12ab0e1a6248e4c0.
- Fetched origin/main: efae4b71, included in candidate f70f4a33 after merging
  local main at c88edf7b. Both merges completed without conflicts.
- Preserve all current main functionality, validate the integrated cost ledger,
  named user/All filters and current OCR boundary, keep default main ports,
  integrate locally and retain the no-push gate.

## Integration corrections

- The new background OCR provider uses queue adapter ID `agent` but bills OpenAI.
  Record its ledger provider as `openai`, retain the frozen job model and convert
  inclusive OpenAI input/cache totals into disjoint billing units. Regression
  verifies owner/actor/business, email feature attribution, one provider request
  and one settlement, with 100 input/80 cached becoming 20 ordinary/80 cached.
- Agent Docker build now copies the cost contract and token normalizer imported
  outside the agent package. All four shared imports pass the actual production
  build-context preflight. No image was deployed or full Docker image built.
- Move the incoming OCR re-export below imports to pass import-first lint;
  normalize merged agent guide formatting without changing its instructions.

## Verification on integrated sources

- Backend `npm test -- --runInBand ai-costs document-ai.worker.spec.ts agent-document.provider.spec.ts`:
  exit 0, 51 passed, 8 isolated MySQL tests skipped (not opted in). Earlier
  isolated MySQL evidence remains historical, not a new integrated-tree DB run.
- Backend `npm test -- --runInBand anthropic-document.provider.spec.ts auto-classification.model.spec.ts link-selector.spec.ts`:
  exit 0, 16 passed in two matching suites; no link-selector Jest suite matched.
- Backend `npm run build`: exit 0.
- Backend `node --test scripts/check-agent-image.test.cjs`: initially 3 failures
  caught missing Docker COPY; after correction exit 0, 10/10 passed.
- Agent `npm run check`: exit 0 after the merged import/format corrections;
  354 files formatting-checked, lint passed.
- Agent `npm run typecheck`: exit 0 with advisory Effect suggestions.
- Agent `npm run build`: exit 0 on final entry-point sources.
- Agent `npm test -- --maxWorkers=1 tests/agent-cost-model.test.ts tests/src/agent/tools/documents/document-analysis.test.ts tests/agent-dictation-limit.test.ts tests/evals/runner/eval-run-git-state.test.ts`:
  exit 0, 19 passed across four files. Initial broad runs were interrupted after
  resource contention and two slow-test failures; they are NOT passing full-suite
  evidence. Both cases also passed on unchanged main e0955df3, 3/3 tests; the
  final focused candidate run passed original thresholds without weakening tests.
- Frontend `npm test -- --watch=false --browsers=ChromeHeadless --karma-config=karma.ai-costs.cjs --ts-config=tsconfig.ai-costs.spec.json --include=src/app/pages/admin-panel/admin-ai-costs.component.spec.ts`:
  exit 0, 12/12 passed. Shared reactive-form disabled-binding warnings remain.
- Frontend `$env:NODE_OPTIONS='--max-old-space-size=6144'; npm run build -- --configuration production`:
  exit 0, hash add327751782d75d, 465 seconds under concurrent machine load.
  Nonfatal initial 3.17 MB budget, stylesheet, CommonJS and unused import warnings.
- No paid evals, live providers, app bootstrap or database writes executed.

## Delivery and cleanup gate

Main was clean before integration; launchers printed frontend 4200, backend 3000,
API http://localhost:3000/, synchronize false. Feature 4202/3002 config remains
ignored and is not copied to main. Recheck these defaults after fast-forwarding
the exact validated candidate. Record final main HEAD in the delivery response.

Retain feature worktree: frontend listener 4202 (PID 4036 at audit) still uses it,
and pre-existing untracked backend/journey-timings.local is preserved/excluded.
Do not stop that server or delete the local file to force cleanup. No worktree
removal or backup claim is made. Preserve feature branch. No push authorized.
