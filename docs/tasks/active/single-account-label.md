# single-account-label

Ready for integration review on codex/single-account-label, based on 4f41ced0907a7aebbc25c765888fdd63482fe848.

Home transaction filters show the name as text for one distinct account in the overview, no account control for zero, and the existing picker for two or more. Clear stale selections when the picker disappears so unassigned items remain visible. No schema, accounting, security, production or external contract changes.

Component behavior verification passed on desktop and mobile templates. All 86 Home tests passed in ChromeHeadless, including multiple payments on one account and a transition from multiple accounts to one. From frontend, using a temporary tsconfig extending tsconfig.setup-spec.json scoped to the Home spec, polyfills and declaration files, ran

    npx --no-install ng test --watch=false --browsers=ChromeHeadless --progress=false --include=src/app/pages/my-account/home-beta.component.spec.ts --ts-config=/tmp/kt-single-account.json

Focused compilation covers this local change. No production build or live manual verification. No task server or demo running.
