# Home classification questions only

Branch codex/clarification-only, W3, shmuel-clarifications-3012. Base a97be09209a055a393c459485066ef9c7d10b7d3.
Review as a follow-up to home-period-policy. No local main integration or push authorized for this revision.

## Outcome

Only actionable clarifications, answer processing progress and operational messages
about loading/saving answers remain. Older server counters cannot reopen the card.
Removed manual review and technical retry UI and POST continuation/retry.
Single and batch terminal failures, exhausted answers (including unsure), and
missing categories without a question end as unclassified, preserving audit data.
No financial fallback or change to rates, ownership, locks, or report scopes.
Historical failures are filtered at read time. No migration or live data writes.
Deploy frontend and backend together. No server or hold required.

## Focused checks

- Final backend 166/166 passed on disposable local MySQL 8 with networking disabled.
  Used the socket setup from docs/tasks/active/webinar-onboarding.md with the local
  MySQL installation and the following command from backend.

```bash
node_modules/.bin/jest --runInBand --silent --runTestsByPath src/auto-classification/{continuation,auto-classification.service,auto-classification.http,auto-classification.mysql}.spec.ts
```

- Chrome desktop and mobile passed 100/100 each. The ignored temporary Karma
  wrapper uses karma.onboarding.conf.cjs with concurrency 1, port 9893 and
  browserNoActivityTimeout 120000. The first concurrent attempt disconnected
  after 30 seconds without a browser message. No test criteria changed.

```bash
NG_BUILD_MAX_WORKERS=2 npm test -- --watch=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=.angular/clarification-only.karma.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/continuation.component.spec.ts --include=src/app/pages/my-account/home-beta.component.spec.ts --progress=false
```

- Initial diagnostic during edits had 7 failures out of 145 including stale
  expectations for 503 and unsure results. The final backend run supersedes it.
- git diff --check passed. No Ionic additions. No live AI calls, cloud changes,
  deployment, release suite or manual testing on main.
- Both builds passed. Angular reported budget and CommonJS warnings.
  `(cd backend && npm run build) && (cd frontend && NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production)`
