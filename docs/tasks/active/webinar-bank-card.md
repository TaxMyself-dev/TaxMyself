# Tamar's bank card and setup success copy

Completed locally on main from 4df189d34447a2d05f7d23e6acf4e7f2ad653714.
The synthetic choices include 9421 with 99420001 and leave 9423 for Max.
Both cards retain independent source identities. Previously approved selections
are preserved. Select 0001 again to add its card to an older bank-only rehearsal.
The shared success screen keeps the heading, lead and purpose question.

Backend fixture verification with ts-jest passed 4/4 (exit 0) using
`npm test -- --runInBand --runTestsByPath src/demo-data/onboarding/webinar-scenario.spec.ts`.
Angular and ChromeHeadless passed 12/12 (exit 0, console warnings) with
`ng test --watch=false --progress=false --source-map=false --browsers=ChromeHeadless --ts-config=.test-tmp/tamar-card.json --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/onboarding-demo-provider/onboarding-demo-provider.component.spec.ts`.
The isolated config extends tsconfig.setup-spec.json with these two specs and polyfills.
These cover the demo choices and both changed screens. No live session, reset,
production, provider API, schema, security or accounting changes.
