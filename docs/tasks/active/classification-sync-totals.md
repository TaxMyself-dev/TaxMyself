# Synchronize classification totals with the breakdown

- Status: `WORKER_COMPLETE`
- Branch: `codex/classification-sync-totals`
- Base: `c2148ea0f`

Show the business expense amount, count, and potential deduction when the
corresponding transaction appears in the breakdown for both regular and demo
accounts. Keep category placeholders hidden.

## Verification

- `git diff --check` passed.
- From frontend, `node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts` passed, seven tests each in desktop and mobile Chrome Headless. The first run exposed two test expectations per viewport that conflicted with the new timing and existing waiting copy. The final run passed after those expectations were corrected.
- Focused Angular template compilation covers this isolated presentation change.
- Local main integration pending separate approval.
