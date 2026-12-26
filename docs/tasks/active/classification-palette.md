# Classification colours

Base 54ee14262 on local main. Reuse welcome screen sky and lime, button and stepper mint, dashboard and navigation greens and blues, and cash-flow gold and aqua. Light colours use dark teal line art over the category colour. Dark colours retain the lightly tinted tile. The same mapping supplies category dots and pie segments. Layout, calculations and timing are unchanged.

## Verification

From the worktree root

```sh
cd frontend && export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH" && ./node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup-category-icon.component.spec.ts
git diff --cached --check
```

All six focused tests passed on both desktop and mobile Chrome Headless launchers (12 executions). Reviewed rendered captures using mocked transactions. No provider calls, production build or physical device testing.
