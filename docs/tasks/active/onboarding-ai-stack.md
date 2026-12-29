# onboarding-ai-stack — Home receipt progress

- Status: APPROVED
- Worker: W3, shmuel-stack-2912-1538, codex/onboarding-ai-stack
- Base: b1350d9995f7fcb1df504548c8ab73390b970562
- Scope: standalone Home receipt stack, local styling, component tests. Owner, run
  selection, persistence, routing and authoritative status belong to the host.
- Acceptance: real concurrent counts, no replay on return, one bounded sample instead
  of an animation backlog, no premature success while saving, clear pause/error/empty
  and result states, accessible responsive controls and reduced motion.
- Verification: isolate Angular template/behavior tests for this component and
  inspect the rendered layout at desktop and mobile widths.
- No server changes, external calls, dependency, database or accounting changes.

## Handoff

- Status: verified locally in W3. Component-only changes are ready for the Home manager.
- Consumers pass a stable runKey for the owner, business and run. Pass null while
  awaiting the first snapshot, not an invented empty result. The first snapshot is
  a baseline. Only subsequent new match keys trigger the 2.75 second highlight.
  Simultaneous matches are grouped. Terminal state cancels the highlight.
- The server supplies name (supplier or file name), amount, currency and stage.
  The card avoids inventing missing transaction dates, card digits or logos.
  Rendering a completed empty result requires a verified empty snapshot.
- Selected Angular test command from frontend:
  NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=/tmp/onboarding-ai-stack-w3-tsconfig.json --include=src/app/pages/my-account/onboarding-ai-stack.component.spec.ts
- Temporary config extends tsconfig.spec.json, types jasmine and node, includes
  only the new spec and src/**/*.d.ts. First pass identified a hidden Karma host
  (zero sizes); applied the existing hydration test setup and restored it after
  each case. Final pass: 5/5 in ChromeHeadless, including 320/1024 width geometry,
  100-document activity, stale replay, interruptions, terminal actions and empty
  results. TypeScript and Angular templates compiled. Consumer wiring and final
  combined verification are with the Home manager. No release build or live tests.
