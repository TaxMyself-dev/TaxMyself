# Classification summary layout and chart colours

Base origin/main 0b55cd1ab. The expense chart and percentage markers use the group icon colour by display name and category ID. Equipment uses the printer colour and generic expense buckets use slate. No changes to amounts, grouping or card timing.

The two totals stay above progress, cards and details from the first result snapshot. Dashes indicate that the first classification is pending. Desktop and mobile keep the two amounts aligned. Measured summary heights in the single-business fixture were 104 and 110 CSS pixels.

## Verification

From worktree root with Node 20.20.2

```sh
cd frontend && export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH" && ./node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup-category-icon.component.spec.ts
git diff --cached --check
```

The initial render run exposed a shared purple colour for equipment and software. After mapping the short equipment name and aligning wrapped mobile labels, all 12 final Chrome Headless executions passed. Reviewed screenshots from both browsers with 1425 and 375 CSS pixels available. Mocked data only. No release build, live provider or physical device test.
