# Onboarding arrival on Home

Base d4df010dfeb199b8e40526df261161208d86f653. Branch codex/onboarding-home-progress.

The direct documents handoff now uses an owner and business scoped status panel above Home. Confirmed documents (matched plus unmatched), matched documents, files still processing and files needing review use the existing run ID checked overview. There is no inferred total or time estimate. While saving, the persistent setup host passes its observed saving flag to Home in memory. Home offers provisional data on demand and requests a fresh overview on completion. A completed mailbox pull with processing attention can show success with a review note. Partial pulls and stops keep distinct messages.

Scope is the direct transition. No change to fetch timing, database, scheduling or production. The saving marker does not survive a browser restart. A different worker may lack the classification status. Durable isolation, frozen onboarding period, re-entry, archive deep links, match highlights and server-side failure recovery remain separate.

## Verification

Commands from frontend. Temporary focused config removed after execution.

    NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/agent-setup/setup-collection.service.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts

The default typecheck includes unrelated legacy specs and fails before browser execution (removed Angular async helper, missing Node types, stale exports). The focused config limited compilation to the three affected specs.

    JSON
    NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/agent-setup/setup-collection.service.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --ts-config=.test-home-arrival.json --karma-config=karma.onboarding.conf.cjs

Initial scoped run had 165 passed and 62 failed, all failures from the new Home template using an alias on an else-if. Changed both to primary conditions. The two setup suites passed all 162 tests on unchanged inputs. Rechecked the entire affected Home suite after the template fix.

    NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --include=src/app/pages/my-account/home-beta.component.spec.ts --ts-config=.test-home-arrival.json --karma-config=karma.onboarding.conf.cjs

65/65 Home tests passed in Chrome Headless. 227 distinct checks covered across focused passes. No live account, broad build or end-to-end provider run. Git whitespace and new Ionic usage checks clean.
