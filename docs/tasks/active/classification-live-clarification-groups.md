# Group clarification results during live classification

- Status: `WORKER_COMPLETE`
- Branch: `codex/classification-live-clarification-groups`
- Base: `d9d4a1b95`

Apply the existing clarification grouping to live previews and saved questions
in the same result response. Regression coverage checks a repeated supplier
and a distinct supplier before, during, and after persistence.

## Verification

- `git diff --check` passed.
- From backend, `node_modules/.bin/jest --runInBand --runTestsByPath src/auto-classification/continuation.spec.ts src/auto-classification/auto-classification.service.spec.ts` passed all 122 tests and compiled the changed TypeScript.
- This change uses the existing result field and does not change the frontend template or toolchain. No production build or browser rerun was required for the isolated backend change.
- Local main integration pending separate approval.

## Clarification group display

The clarification section heading shows the case count. Within the section,
each grouped supplier shows its transaction count. Opening a supplier group
reveals each transaction and amount.

- From frontend, `node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts` passed 10 tests each in desktop and mobile Chrome Headless after removing the aggregate transaction summary. The focused check compiled the changed template and verified per-group counts, displayed amounts, and incremental updates.
- Reused the passing backend evidence for unchanged backend inputs.
