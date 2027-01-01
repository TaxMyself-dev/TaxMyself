# Archive amount

W3, codex/archive-amount, shmuel-archive-01a2cbe2, base ae8dd5d418ef3e196057e907767789cd3ebd638e.
Show the original amount and currency in the archive, falling back to ILS
when only the shekel amount is available. Preserve zero and signed credits.
Unknown amounts display a dash. Reuse the existing archive response fields
and loaded document and expense rows without extra queries or schema changes.

Minimal checks requested. Node TypeScript transpile diagnostics, column binding
and five formatter cases passed. Focused backend test command from backend
is `node_modules/.bin/jest --runInBand --runTestsByPath src/documents/archive-final-outcomes.spec.ts --silent`.
All 11 Jest tests passed. No full build or browser run.

WORKER_COMPLETE at 87cb1fd428d24bc55ea0dbda2c1518851ed4a948.
Shmuel approved local integration on ae8dd5d41. Main start-local.js --print-config,
development environment and backend PORT verified on 4200 and 3000 with API
http://localhost:3000/ and no shell PORT override. Both listeners active.
Manual verification and push approval pending.
