# Rerun document matching from the dashboard

The sparkle button beside the dashboard summary runs the existing intake matcher
for the signed-in owner. The account needs access to banking and expenses.
The selected business is checked for dashboard access. The matcher
checks eligible pending documents and cached transactions across the owner's
businesses and periods and preserves existing links. The request does not pull
provider data or process new files.

The dashboard shows the count of new links and refreshes the selected overview
while keeping its period and filters. Delegated and impersonated sessions cannot
invoke the action. The new authenticated endpoint is POST /home-beta/rematch,
with a business number in the request body and a paired count in its response.
No schema, accounting rules, provider integration, or deployment changes.

## Local verification

The executable changes were tested together on base 087f57538e85d.
The dashboard spec uses HTTP fixtures and checks the icon at 320px and 1000px.

- In backend, `npm.cmd test -- --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/reports/intake-matching.spec.ts`
  passed 34 tests in session 71050.
- In frontend, `npm.cmd test -- --watch=false --browsers=ChromeHeadless --ts-config=node_modules/.cache/dashboard-rematch/tsconfig.json --include=src/app/pages/my-account/home-beta.component.spec.ts`
  passed 38 tests in session 36988 with CHROME_BIN set to Edge. The temporary config
  extends the project test config, adds the installed Node types, and narrows spec discovery.
  The first launch lacked Node declarations. The second compiled, but Chrome
  crashed before capture. A local HTML diagnostic passed in Edge before the final run.
- `npm.cmd run build` passed in backend and frontend in session 97070. Angular
  reported style, CommonJS, and initial bundle size warnings.

Raw logs with timestamps and exit codes are in the task workspace under
dashboard-rematch-*.log. Full release checks and live database runs were outside this verification.
