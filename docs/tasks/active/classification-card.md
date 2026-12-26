# Onboarding classification card

Branch codex/classification-card builds on local main 62eb95fc4, which contains the earlier onboarding feed missing from origin/main fb3592126. Frontend only. No integration or push.

One live result per 1500 ms. The merchant appears first, followed by the decision, then a 300 ms transfer starting at 1050 ms. The group receives its row at 1350 ms. Closed details stay closed. Reduced motion skips animation. Saved history displays directly. While cards play, the summary totals and progress retain server values and the breakdown follows arrivals. The final batch is bounded to five cards including any active card. Other results go straight to the breakdown. No changes to classification, persistence or backend APIs.

## Verification

From worktree root

```sh
cd frontend && export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH" && ./node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts
git diff --cached --check
```

Four passing Chrome Headless executions on the final code with the real Angular template and mocked data. Inspected captures from both configured test browsers, including a mobile viewport set to 390 by 844 with 375 CSS pixels available. Checked queued arrivals, repeat polling, delayed category updates, manual collapse, final state and layout. No live provider, physical phone, full build or unrelated test suites.
