# w5-webinar-demo-intake - Webinar demo user

- Status: IN_PROGRESS
- Manager: primary integration manager
- Allocation: RESERVED W5 (webinar-dev), eharel-branch-4
- Owner: 01a2b68e-aee3-7640-a516-ce3b7e37f8ef
- Base: 753f256f38c0e94fcc8f7958c6159c87082f0778 (origin/main)
- Ports: none allocated

Elazar released the prior webinar hold. Acceptance requires a clean fast-forward from 1ff1fd3aa to the fetched main, a dedicated KeepInTax chat and no implementation before Elazar supplies the brief directly. W5 verified clean at 0/0. Retain ignored files. Initial intake completed before the direct brief.

## Direct brief — Tamar Cohen demo banking consent

Reproduce the first Connect now click during onboarding with synthetic demo data. The consent prompt currently appears only after navigating back. If reproduced, fix the immediate cause in the affected Angular flow only. If not reproduced, report evidence before changing behavior.

- First click shows required consent before provider navigation. Cancel stays on the current step. Accept opens the simulated provider once. Returning must not trigger a stale or duplicate prompt. Preserve existing consent rules and real banking behavior.
- Focused Angular ChromeHeadless tests for first click, consent, simulated navigation and return. Verify test port availability, use existing UI controls and no new Ionic. Record repro, results, ports and remaining risks in the handoff.
- No live banking, production, schema changes, integration, push or deployment. Local worker commits only. Manager owns shared documentation and review.
