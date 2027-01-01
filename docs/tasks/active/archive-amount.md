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
