# Gmail discovery and permission integration

Combined f39bb2fd0 with the permission work on 221e8df09 and 0dc906ec4.
Retained the backup action event and both pipeline regression cases.
Added contextual mail-action classification and MIME duplicate protection.
No database, environment, main or deployment changes.

Focused verification on the combined code, from backend, 366 tests in 15 suites passed.

    node_modules/.bin/jest --silent --runInBand --runTestsByPath src/email-intake/email-pipeline.spec.ts src/email-intake/links/link-policy.spec.ts src/email-intake/links/link-empty-capture.spec.ts src/email-intake/links/link-intake.spec.ts src/integrations/services/composio-client.service.spec.ts src/integrations/services/gmail-reader-refresh.spec.ts src/integrations/providers/email-message-cache.spec.ts src/integrations/providers/connected-email.provider.spec.ts src/email-intake/links/link-non-document.spec.ts src/email-intake/links/link-retained-limit.spec.ts src/email-intake/email-intake-runs.spec.ts src/email-intake/email-intake.store.spec.ts src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/composio-gmail.provider.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts

Earlier focused run caught the Hebrew final-letter variant of the singular
click prompt. The corrected expression and regression cases passed in the
combined run. A separate private source replay checked known PDF retention.
The replay is not a production performance measurement. Ordinary pulls still
use their original source configuration.

## Stage A handoff

Base 022696ca26e0cc949bc3378b6b7f838a91f040bc. Focused verification in backend
passed 258 tests in 10 suites, including fallback storage with mocked persistence.

    node_modules/.bin/jest --silent --runInBand --runTestsByPath src/email-intake/email-pipeline.spec.ts src/email-intake/links/*.spec.ts src/integrations/services/gmail-reader-refresh.spec.ts src/integrations/services/gmail-reader.service.spec.ts

Private discovery replay retained all 21 previously positive PDF occurrences,
ranked two direct originals first and filtered 30 further auxiliary actions.
Review covers 97 candidates by context, with one inferred ordinal match.
Only the two approved originals were fetched for confirmation. No real STORE
or new DEV import on this revision. Verify actual original/copy fingerprints
and Drive retention in isolated DEV before enabling ordinary imports.
Separate attachment queue work remains on codex/gmail-priority-dev.
No main merge, push, deployment or schema changes.
