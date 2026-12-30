# settings-add-bank

Ready for review on codex/settings-add-bank from d0fed7955c351826c700a56a748d87b45d101465.

Settings > Open Banking places the Home add-account action next to permission management. The latest management status overrides the cached profile. Only eligible connected owners can proceed. Reuse the setup consent dialog and pass transient consent to the existing billing route after checking the owner and access again. No provider requests on button display. No changes to backend, security policy, accounting, schema, provider contracts or deployment.

Component tests and template compilation passed. From frontend, using a temporary config extending tsconfig.setup-spec.json with local type roots, both specs, polyfills and declarations, ran

    npx --no-install ng test --watch=false --browsers=ChromeHeadless --progress=false --include=src/app/pages/settings-new/settings-new.page.spec.ts --include=src/app/pages/settings-new/settings-navigation.spec.ts --ts-config=/tmp/kt-settings-add-bank.json

30/30 passed, including fresh consent, owner change, busy state, disconnection and restricted access. No live bank connection, visual check or production build. Manual check on desktop and mobile should open the consent dialog and allow cancellation without navigation. No task servers or holds.
