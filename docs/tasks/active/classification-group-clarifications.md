# Group clarification cases in classification results

- Status: `WORKER_COMPLETE`
- Branch: `codex/classification-group-clarifications`
- Base: `c2148ea0f`

Reuse the continuation screen's grouping for saved clarification items.
Count cases in the classification breakdown and keep grouped transactions
available in a collapsed detail. Transactions without a saved group appear
as individual cases.

## Verification

- `git diff --check` passed.
- From backend, `node_modules/.bin/jest --runInBand --runTestsByPath src/auto-classification/continuation.spec.ts src/auto-classification/auto-classification.service.spec.ts` passed 120 tests. The new test initially failed because its fixture omitted the count row. After the fixture correction, rerunning that case with `--testNamePattern "returns the same group IDs"` passed. The 120 passing results are reused from the initial invocation with the same product code.
- From frontend, `node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts` passed seven tests each on desktop and mobile Chrome Headless.
- Focused checks compiled the changed TypeScript and Angular template. No package production build was required under the compilation gate.
- Local main integration pending separate approval.
