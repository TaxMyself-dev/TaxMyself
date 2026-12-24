# Mailbox disconnection

Base: 873ac77a244c08077002c5320477312466cb439d

The settings screen uses the existing authenticated email DELETE route for Gmail and Outlook, including retries. The confirmation and both result messages use the provider on the selected mailbox, with Gmail as the fallback for older responses without a provider. There are no backend, database, accounting or deployment changes.

## Verification

From frontend:

```text
node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --karma-config=karma.email-document-links.conf.js --ts-config=tsconfig.email-spec.json --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts --include=src/app/services/integrations.service.spec.ts
```

Exit 0, 42 passed on the final executable inputs. The run started at 21:53:24 +02:00 (PID 24360, process session 89644) and ended at 21:55:19 +02:00. Output is in mailbox-disconnect-tests.log. The component and Angular template compile in this run. The service spec verifies the DELETE method and URL. The UI regressions cover successful and failed disconnects for each provider with mock responses. No live mailbox disconnection was performed. Focused compilation covers this local UI change; the full production build was skipped.

Remote completion now requires a direct Composio 404 for every saved connection ID. Ownership must be verified before deletion. If an ID still exists or verification fails, the server retains the pending disconnection and the settings screen offers a retry. This uses the existing pending field and endpoints.

Focused backend verification on 2026-12-22 (base 5d840e79b with the confirmation patch):

```text
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/integrations/services/composio-client.service.spec.ts src/integrations/services/email-connections.service.spec.ts src/integrations/services/user-integrations.service.spec.ts src/integrations/integrations.controller.spec.ts
```

79 tests passed across four suites with exit 0. Jest PID 18276, process session 88150. The run finished at 13:24:13 +02:00. No live connections were changed during verification. The API contract and schema are unchanged. Untracked provider connections are outside the scope of this confirmation check.

## Provider connections missing from KeepinTax

Disconnection scans every page for the same Composio user and configured Gmail or Outlook integration. It identifies untracked connections by the provider's stable mailbox ID. The backend saves verified matches in the existing retired connections field before attempting deletion. Each deletion must pass the direct absence check. A second scan after deleting untracked connections detects matches that appeared during cleanup.

A connection whose identity cannot be verified stays untouched and keeps disconnection pending. This includes expired entries that cannot return a profile. Connections belonging to another user or a different mailbox remain outside the cleanup. The existing API response and schema are sufficient for this flow.

The same four-suite Jest command above passed with 82 tests on 2026-12-23 on base 779caf241 plus the discovery change. Run started at 09:48:08 +02:00, Jest PID 19972, session 32866. Exit 0 at 09:49:28 +02:00. The DEV MySQL read-only probe confirmed the JSON merge handles both empty and populated values. The end-to-end disconnect was not run against live Composio for this revision.

## Local main integration

Integrated the two backend disconnect commits from codex/mailbox-disconnect
against main 3f26ee56b while preserving connection audit stages. The four-suite
Jest command above passed 88 tests on the resolved merge tree. The run started
at 10:45:03 +02:00 on 2026-12-23 (Jest PID 20732, session 9965) and exited 0
at 10:45:54. The following npm run build exited 0 at 10:46:49. The workspace
log is mailbox-disconnect-main-integration.log. No frontend files changed
relative to main. No live mailbox was disconnected during verification.
