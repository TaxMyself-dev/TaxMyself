# Customer-facing banking demo walkthrough

- Branch: codex/onboarding-webinar-flow
- Base: 78b167fa2

The existing onboarding demo provider opens the simulated Feezback selector,
consent, provider handoff, sample ID, account or card choice, and review.
Finish with the existing synthetic outcome and return target. The visual
design separates destinations, with no real provider authentication.

## Verification

- Angular Karma targeted the onboarding-demo-provider component in ChromeHeadless,
  tsconfig.onboarding-demo-spec.json, isolated port 9889. Seven passed, exit 0,
  session 67527, started 2026-12-21 14:53:10 +02.
- Both provider routes, the handoff screens, example ID gating, approval,
  combined selection payload and host return passed. Layout assertions covered
  visible 940px and 360px containers. Ionic hid the unhydrated document during
  the first two runs, so the fixture now sets hydration during measurement.
- Log: workspace verification/webinar-flow-browser-hydrated.log.
- The test compiled the component and its SCSS against mocked API responses.

## Follow-up: setup wait and provider screens

The bank consent dialog shows progress from the click. Setup starts status
loading alongside the setup read and releases the screen without waiting for
the synthetic connection list. An acknowledged assignment updates its row
without another full setup load. The provider flow includes source choice,
account type and identity summary, permissions, provider identity and review.

ChromeHeadless Karma used a temporary isolated configuration on port 9889.
The combined setup, consent and provider run (session 7963, start 15:22:52
+02) passed both unchanged consent/provider specs and 63 of 64 setup specs.
The last setup fixture now awaits the initial read before using a fake clock.
The focused setup rerun (session 48167, start 15:24:27 +02) passed 64/64,
exit 0. Product code was identical for both runs. Logs are in workspace
verification/webinar-tune-*.log. Frontend 4227 and backend 3027 returned 200.
