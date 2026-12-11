# Agent performance probe packaging

Status: VERIFIED. Base: 2a02d15e1. Integration checkout: .test-tmp/clean-hosted-checkout.
User requests fixing the failed production deployment preflight.
Acceptance: the production agent-build stage includes the transitive performance
probe dependency at its imported path; removing it must fail the preflight.
Change: one explicit COPY, targeted regression, agent packaging topic documentation.
No application logic, schema, credentials, provider calls or deployment changes.
Verification is limited to the failing build-context command and its focused
preflight tests. Unchanged application builds/tests are not repeated.

Passed (exit 0): node scripts/check-agent-build-context.cjs reports all 9 shared
files available. node --test --test-name-pattern='preflight|all shared agent imports'
scripts/check-agent-image.test.cjs: 5 passed, 0 failed. No full Docker/cloud build
or production release executed; only the reported missing-source blocker is verified.
Main was clean and matched origin/main. Effective local ports verified by startup
print-config: frontend 4200, backend 3000, API http://localhost:3000/;
synchronize=false. Diff review and whitespace check passed. Topic docs synchronized.
