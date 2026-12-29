# agent-memory — Confirm original text below the business summary

- Base d4df010dfeb199b8e40526df261161208d86f653 on codex/agent-memory.
- Local development only. No authorization to integrate, push or deploy.

## Behavior

Both adding information and correcting a preview show the new text under the
business summary. Signed input is authoritative for storage. Accept writes
the original notes and replies in the same versioned business memory proposal
as the summary. A preview, cancellation or rejected draft cannot commit notes.
Personal notes stay with the selected business. No schema, banking, approval
policy or accounting change. The preview response adds pendingNotes.
See backend/src/agent-onboarding/README.md for limits and lifecycle.

## Focused checks

From the checkout root, on the feature code plus the test-only follow-up for
the shared component. No changes to application code between verification runs.

    cd backend && npm test -- --runInBand --runTestsByPath src/agent-onboarding/understanding-preview.service.spec.ts src/agent-onboarding/setup.controller.spec.ts src/agent-onboarding/business-understanding.spec.ts

79 passed. Controller prewarm warning exercised by failure fixture. Uses
mocked model and persistence, including projection of the confirmed note on read.

    cd backend && npm run build && cmp src/assets/business-understanding/skill.he.md dist/assets/business-understanding/skill.he.md

Passed. The model instructions are included in the backend output.

Temporary frontend/tsconfig.memory-local.spec.json for the two consumers:

    {"extends":"./tsconfig.agent-profile.spec.json","include":["src/app/components/my-agent/my-agent.component.spec.ts","src/app/pages/agent-setup/setup.component.spec.ts","src/**/*.d.ts"]}

    cd frontend && NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --progress=false --browsers=ChromeHeadless --ts-config=tsconfig.memory-local.spec.json --include=src/app/components/my-agent/my-agent.component.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts
    cd frontend && NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --progress=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/understanding-preview.component.spec.ts

Chrome Headless passed 136 consumer tests and 11 shared preview tests.
These cover the original text including multiline content, unchanged summary,
signed-only requests, explicit acceptance, cancellation and stale context.

    cd frontend && NODE_OPTIONS=--max-old-space-size=5120 NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production --progress=false

Production build passed with bundle and stylesheet size warnings and the exceljs CommonJS warning.

No real user data, cloud, paid model calls, live database, release suite or
deployment. To smoke-test with an owner, add a personal note, use the
correction action, check both lines below the business summary, cancel,
then repeat with confirmation and reload the selected business.
