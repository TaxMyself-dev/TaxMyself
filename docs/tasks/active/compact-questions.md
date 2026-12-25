# Compact classification questions

Base e904faaa. The shared clarification dialog uses a conversational Hebrew introduction, a one-line answer that grows with its content, and one visible payment per question. A disclosure shows the remaining payments. The total scope stays visible even while collapsed. Each question starts collapsed. No changes to generated questions, submission, accounting rules, external contracts, security, schema or deployment.

From frontend, Node 20.20.2 and Chrome Headless 158. The local Karma wrapper only adjusts the working directory and port (9943). Omit --karma-config for the standard port.

```sh
npm ci --prefer-offline --no-audit --no-fund
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=/tmp/mhome/karma.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/continuation.component.spec.ts
```

11 specs passed with synthetic data. Verified collapse, expansion, reset, grouped submission, 48px initial field, multiline input, wrapping, shrinking and layout containment at 320, 390 and 800px. Jasmine reports an existing owner-switch test without explicit expectations. No live microphone, user account, physical device or release build tested.

## Local integration with the mobile missing-document filter

Combined 6a49f8e4 and bb367e30 on e904faaa. Verified main start script, Angular development settings, backend PORT, API settings and active process working directories. Frontend 4200 and backend 3000 are served from main with API http://localhost:3000/ and no port override.

Combined verification from frontend with the same local Karma wrapper

```sh
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=/tmp/mhome/karma.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --include=src/app/pages/my-account/continuation.component.spec.ts
```
