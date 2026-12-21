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

## Follow-up: reference layouts

The reference screenshots informed the compact source menu and permission form,
the grouped bank account selection, and the example card tiles and review panel.
The screens use shared Keepintax buttons and carry a visible practice-data label.
The completion screen describes the approved sharing, including when a user
returns to the summary after opening the source list again.

ChromeHeadless ran the targeted provider spec on base 4463e3144 plus the final
template and SCSS, using tsconfig.onboarding-demo-spec.json and a temporary Karma
configuration on port 9893. All 7 passed, exit 0, session 11838, start
2026-12-21 20:26:50 +02. Visible 360px and 940px checks cover the source menu.
The test compiled the changed template and SCSS. Log:
workspace verification/webinar-layout-browser.log.

## Follow-up: reference colors and controls

Applied provider-specific colors, button shapes, field treatments and selection
states to the synthetic banking screens. Feezback account type uses PrimeNG
radio controls. The screenshots guide the visual treatment, with a persistent
demo label and a synthetic identity step.

The focused ChromeHeadless provider spec compiled the template and styles and
passed 7/7 on base c48b56fdb plus the final provider and spec changes.
Karma ran on port 9893, session 45137, starting 2026-12-21 20:45:01 +02.
The last run exited 0 after the radio fixture was updated to let Angular settle
its template-driven value before assertion. Coverage includes provider routes,
radio selection, source and duration layouts at 360px and 940px, and return.
Log: workspace verification/webinar-reference-browser.log.

## Follow-up: mailbox demo walkthrough

Gmail and Outlook now share a simulated handoff, mailbox picker, account
confirmation, permission review and success screen. The walkthrough sends only
the existing fixture mailbox key through the synthetic outcome endpoint.
Settings still exposes explicit document collection after verification.

The targeted provider spec passed 8/8 in ChromeHeadless on base 649470c55 plus
the final mailbox template, styles and spec, exit 0. Karma ran on port 9893,
session 62237, starting 2026-12-21 20:53:33 +02. Both providers cover backing
out of permission review, choosing the mailbox again, approval and host return.
Permission screens were measured at 360px and 940px. The run compiled the
affected Angular template and SCSS and retained the banking walkthrough checks.
Log: workspace verification/webinar-mail-browser.log.
