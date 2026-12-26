# One-second onboarding classification cards

Local main base 885446ce0, branch codex/classification-card-speed. Supersedes the timing in classification-card.md. The 1000 ms cycle starts the transfer at 700 ms and updates details at 900 ms. No backend or polling changes.

Four passing Chrome Headless executions with mocked data (1425 and 485 CSS pixels), Node 20.20.2. Commands from the worktree root

```sh
cd frontend && export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH" && ./node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts
git diff --cached --check
```
