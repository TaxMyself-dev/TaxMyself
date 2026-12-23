# Mailbox disconnection

Base: 873ac77a244c08077002c5320477312466cb439d

The settings screen uses the existing authenticated email DELETE route for Gmail and Outlook, including retries. The confirmation and both result messages use the provider on the selected mailbox, with Gmail as the fallback for older responses without a provider. There are no backend, database, accounting or deployment changes.

## Verification

From frontend:

```text
node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --karma-config=karma.email-document-links.conf.js --ts-config=tsconfig.email-spec.json --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts --include=src/app/services/integrations.service.spec.ts
```

Exit 0, 42 passed on the final executable inputs. The run started at 21:53:24 +02:00 (PID 24360, process session 89644) and ended at 21:55:19 +02:00. Output is in mailbox-disconnect-tests.log. The component and Angular template compile in this run. The service spec verifies the DELETE method and URL. The UI regressions cover successful and failed disconnects for each provider with mock responses. No live mailbox disconnection was performed. Focused compilation covers this local UI change; the full production build was skipped.
