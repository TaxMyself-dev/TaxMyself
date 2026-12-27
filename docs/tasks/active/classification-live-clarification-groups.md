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
