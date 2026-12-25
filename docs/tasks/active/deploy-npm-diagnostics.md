# Production dependency installation diagnostics

- Status: READY_FOR_MAIN_APPROVAL
- Branch: codex/deploy-npm-diagnostics
- Base: b85a9569776ea950eb1a6dfadf2407fd5b4993e3

When the backend Docker production dependency installation fails, look for the
`[npm-ci]` summary in Cloud Build. It reports npm error codes and recent failed
fetch attempts when npm recorded them. The summary includes hostnames and public
npm registry tarball package names. It omits raw debug lines and full request URLs.
The installation keeps its original exit status.

The extracted Docker command passed shell fixtures for successful installation
and a failed installation with exit 37. The failure fixture checked omission of
query strings, credentials, private paths and raw stack lines.
`node --check backend/scripts/report-npm-ci-failure.cjs` and
`pwsh -NoProfile -File scripts/tests/deploy-build-cache.Tests.ps1` passed.
A full image build was blocked by the inactive local Docker engine.

The backend cache key changes with the Dockerfile and diagnostic helper. The
frontend and smoke input trees and shared release scripts are unaffected.
No schema, configuration, dependency, accounting or API contract change.

The production install now copies the development stage's npm _cacache and
prefers cached entries while allowing registry access for misses. The lockfile
and failure summary are unchanged. With npm 11.6.2, a local registry fixture
verified zero tarball requests on the production install, removal of dev
dependencies, and byte-for-byte lockfile preservation. The shell failure
fixture and cache tests also passed with the updated flags.
