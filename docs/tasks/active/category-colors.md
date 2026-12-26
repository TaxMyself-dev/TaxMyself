# Onboarding category colours

Based on local main efac327f7. Angular renders local line SVGs with pastel backgrounds in the live card, breakdown and individual rows. The eight named expense categories take precedence over keyword matching. Older business groups can show more specific transaction icons, and home utilities retain lightning and water symbols. No changes to accounting categories, grouping or card timing.

Unknown names receive a tag with a stable palette index based on categoryId (normalized name for legacy responses). Saved and live results expose this optional parent ID from the already loaded owner-scoped catalog. No migration, extra query or model call.

## Verification

Run each command from the worktree root

```sh
cd backend && npm test -- --runInBand --runTestsByPath src/auto-classification/auto-classification.service.spec.ts -t 'returns full charged amounts|streams onboarding previews'
cd frontend && export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH" && ./node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup-category-icon.component.spec.ts
git diff --cached --check
```

Two selected Jest cases passed (84 unrelated skipped). Five Angular cases passed in each of two Chrome Headless browsers. Reviewed desktop and mobile captures at 1425 and 375 CSS pixels. Mocked data only. Existing reactive form warnings. No production build, provider calls or release. No Ionic additions.
