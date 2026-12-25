# Onboarding demo names

- Status: COMPLETE_LOCALLY
- Task manager: Codex (direct work on the current checkout, as requested)
- Branch: main
- Base commit: fb4081c6501fc6a0f38f05d8f1b175ed1f6089c5

## Acceptance and scope

- Display the exempt profile as `עמית ברמן` and the licensed profile as `תמר כהן`.
- Remove onboarding, occupation and business-type suffixes from profile labels.
- Use the same first/last names on registration and reset.
- No live database changes, schema, accounting, authorization or external-contract changes.
- No integration, push or deployment requested.

## Verification

Backend fixture/service tier: run registration.fixture, webinar-reset and
webinar-admin Jest specs with ts-jest diagnostics. These cover the labels,
stored name reset and the direct login consumer of WEBINAR_NAMES. Update the
existing MySQL assertion without running database integration for a name-only
change. No broader suites or production build are needed.

## Handoff

- Verification: `npm test -- --runInBand --runTestsByPath src/demo-data/onboarding/registration.fixture.spec.ts src/demo-data/demo-data.service.webinar-reset.spec.ts src/demo-data/demo-data.service.webinar-admin.spec.ts`
  from backend passed: 3 suites, 29 tests, exit 0. ts-jest diagnostics compiled
  the fixture and service graph. No database integration or visual check run.
- Complete diff reviewed; `git diff --check` passed.
- Documentation: demo-data/AGENTS.md and onboarding-demo-users.md.
- Existing user rows retain their old names until an explicit reset; reset also
  clears the previous rehearsal. No reset was performed by this task.
