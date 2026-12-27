# Classification category reveal

- Status: `WORKER_COMPLETE`
- Worktree: Keepintax small slot 3
- Branch: `codex/classification-category-reveal`
- Base: `08abf7387e413c82d4098e5494fd55902be53e3d`

Show each category or additional group when its first transaction is visible.
Keep the ticket colors and existing category targets. The first ticket for a
hidden group flies to the breakdown heading.

## Verification

- `git diff --check` passed.
- From frontend, `node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts` passed on the source diff in this commit, six tests each in desktop and mobile Chrome Headless. The render tests compile and exercise the changed template, so the isolated-fix compilation gate requires no production build.
- Local main integration pending separate approval.
