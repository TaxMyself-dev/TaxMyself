# Gmail authorization and source reuse

Base 7317b89cd0678b3c088fc6317e9255f4fb172b42. Local codex/gmail-check-sharing. Pending Shmuel's integration decision.

- Only overlapping read requests with the same environment, owner, connected account, Gmail auth config and run context can join an outstanding lookup. Identity, lifecycle, removal and Outlook paths stay independent. No completed authorization is reused.
- Scope derived links and one-use attachment locators to the run and mailbox in memory for at most 120 seconds. No persisted permission or schema change. A cache hit requires current search consent, active mailbox, sender checks and remote membership. Missing data goes through the original MIME path. A rotated attachment ID gets one fresh read on NOT_FOUND only.
- Combined progressive Gmail trials reaching LINKS discover both sources at READ. Mark successful discovery in the same fenced transaction. FILTER selects or skips sources. Downloads still wait for their stage. Unmarked messages, older runs and failed link parsing keep the second pass. Ordinary scans stay attachment-only.
- One source check after queue admission covers immediate HTTPS entry. Later selections, model reservations and browser actions still validate access. PDF and network protections unchanged.

## Verification

Final focused test pass from backend after kit-pool sync, 268/268 in 12 suites, 54.296s.

    node_modules/.bin/jest --silent --runInBand --runTestsByPath src/email-intake/email-pipeline.spec.ts src/email-intake/email-pipeline-reset.spec.ts src/email-intake/links/link-intake.spec.ts src/email-intake/links/link-policy.spec.ts src/email-intake/links/link-browser-failure.spec.ts src/email-intake/links/link-empty-capture.spec.ts src/integrations/providers/connected-email.provider.spec.ts src/integrations/providers/email-message-cache.spec.ts src/integrations/services/gmail-reader-refresh.spec.ts src/integrations/services/composio-client.service.spec.ts src/integrations/providers/composio-gmail.provider.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts

The prior 6-suite run had 152 passes and one exact virtual time mismatch. The last attachment avoids the fixture's 80ms lookup (417223 to 417143 ms). The reviewed control was reproduced with 166 uploads, 41345 units and peak 5990. Focused rerun passed 69 tests, 62 excluded by name. Other benchmark profiles were run before staged-only edits. No thresholds relaxed.

Offline paired simulations against the base used test doubles for network, SDK, storage, SQL and PDF verification. At 340ms per account lookup, the 629-message ordinary scheduler fixture went from 1194 to 577 checks and 423571 to 423125 virtual ms. At 700ms it went from 1147 to 497 checks and 450084 to 436060 ms. Both retained 166 uploads. Quota pacing dominates.

Staged simulated discovery followed by downloads in four slots, with one attachment per five messages and one link per ten. At 640 messages, 1464 to 742 body reads, 567 to 233 checks and 477540 to 287160 virtual ms, same 192 outputs. The fixture serializes phases, omits quota delays, Drive, parsing costs on the virtual clock, real SQL, browser, AI and scheduling overhead. It does not predict live wall time. No live mailbox/import, full build, deployment or quota change. Four overlapping files checked clean via git merge-file -p against f39bb2fd0. No combined runtime test or integration.
