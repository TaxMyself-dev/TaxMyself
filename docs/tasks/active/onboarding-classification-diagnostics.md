# Diagnose missing onboarding classification proposals

- Status: `WORKER_COMPLETE`
- Base: `29a55de76dd7b0997f88802244fdd856b2d8fb68`
- Branch: `codex/onboarding-classification-diagnostics`

The automation path now logs a safe stage and failure code per affected transaction. Raw provider output, exception text and transaction contents are excluded. Classification policy, failure UI and storage are unchanged.

## Verification

The targeted Jest invocation used `--runInBand --runTestsByPath` with the preview service, preview model and auto-classification service specs. The name filter selected the automation diagnostics, failed-group and incremental-save regression cases. Five cases passed and the unselected cases, including the model suite, were skipped. TypeScript compilation occurred through ts-jest. No production build or live model call was requested.

The distinct DEV data reset is pending read/write access. The direct MySQL connection reset and Google Cloud reported that interactive reauthentication was needed. No account data was mutated.
