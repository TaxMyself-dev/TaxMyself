# Onboarding expense breakdown

Direct work on main at fb3592126c2148ec1f63fc4df29967126e40f6c5.

Group עסק by subcategory for all owners, merging supplier and consulting,
accounting, office and delivery, and both fee paths. Keep vehicle and household
groups intact. Expanded rows retain the source classification. No catalog,
schema, accounting, security, external service or production changes.

Component behavior verification uses the isolated setup.render.spec.ts with
Angular template compilation and ChromeHeadless. The existing result view is
the direct consumer. No API or routing changes require further suites.

Completed locally. From frontend, ng test --watch=false --progress=false
--source-map=false --browsers=ChromeHeadless --ts-config=.test-tmp/setup-display.json
--include=src/app/pages/agent-setup/setup.render.spec.ts passed 3/3 (exit 0).
The local config extends tsconfig.setup-spec.json with just this spec and polyfills.
Chrome GPU startup failed in the sandbox before tests ran. The retry outside
passed with Angular reactive form disabled warnings. No live account used.
