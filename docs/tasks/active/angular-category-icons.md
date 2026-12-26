# Angular classification icons and admin tab regression

Base 0bd802894 on local main. Branch codex/angular-category-icons.

The eager setup host imported the standalone Ionic bundle for one icon. In the isolated reproduction the segment labels received pointer events, the selected value became undefined and the panel emptied. Setup now renders local SVG paths through Angular for the ticket, category and subcategory. Existing legacy controls remain in place. The admin layout test loads the setup host and clicks the element under each label, checking alignment and the selected panel. The auth stub includes the current owner lookup.

## Verification

Node 20.20.2 and Chrome Headless 158 with mocked data. Four setup executions passed at 485 and 1425 CSS pixels, including SVG rendering and the 1000 ms cycle. Four admin executions passed at 320, 360, 390 and 1366 CSS pixels with all eleven tabs. The focused runs compile the affected TypeScript and templates. No release build, signed-in browser session or live services were used. No schema, backend, security, accounting, external contract or deployment changes.

```sh
cd frontend && export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH" && ./node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts
cd ..
cd frontend && export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH" && ./node_modules/.bin/ng test --watch=false --progress=false --browsers=ChromeHeadless --ts-config=tsconfig.admin-layout.spec.json --include=src/app/pages/admin-panel/admin-layout.spec.ts
cd ..
git diff --cached --check
```

## Local integration on 2026-12-26

Approved for local main only. The candidate has the same frontend tree as b945fe863. Reused the eight passing executions above under the exact-tree rule. Before integration, checked node frontend/scripts/start-local.js --print-config, Angular development serve options, backend PORT, process overrides, ss -ltnp and the served main.js. Main serves frontend 4200 and backend 3000 with http://localhost:3000/ and no port overrides. No push or deployment.
