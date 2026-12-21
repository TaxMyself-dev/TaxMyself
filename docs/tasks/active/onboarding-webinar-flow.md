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
