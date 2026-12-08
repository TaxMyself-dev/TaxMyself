# AI cost module startup dependency fix

- Branch: codex/ai-cost-analytics; existing feature worktree
- Base: 057c7d835c66904be5526717bd33b086daf8b56c
- User reported Nest cannot resolve FirebaseAuthGuard's DelegationRepository in AiCostsModule.

## Root cause and change

Controller @UseGuards attaches real guard instances in the consuming module context. UsersModule exports guard/service providers but not the repositories required when Nest instantiates the controller's guard there. Register TypeOrmModule.forFeature([Delegation, User]) directly in AiCostsModule, following the existing AgentHarnessModule pattern. No guard removed or authorization weakened. No schema/data/feature-setting changes.

The previous accounting tests mocked both guards for their metadata assertions and therefore did not catch the missing module dependencies. Added a separate module-level test retaining the real AiCostsModule, TypeORM repository factories and authentication/admin guards. Only the database implementation and unrelated UsersModule/UsersService infrastructure are replaced with offline fixtures.

## Verification

- `npm test -- --runInBand ai-costs/ai-costs.module.spec.ts`: exit 0, 2 tests passed. Actual module compiles; an anonymous HTTP request receives 401 without a DB query; real AdminGuard refuses non-admins and checks the real actor rather than represented owner.
- Initial diagnostic using all original user infrastructure was canceled during slow compilation before a result; it is not reported as a failed or passing run. Isolated only unrelated upstream account infrastructure for the final test; no guard mocks or timeout relaxation.
- `npm run build`: passed (exit 0).
- Read-only HTTP GET to the already-running local backend at http://127.0.0.1:3002/admin/ai-costs returned 401, confirming the startup path is serving and unauthenticated access remains protected. Did not start/restart the real application.
- `git diff --check`: passed. Final test-file formatting/import cleanup changes no assertions or production behavior.
- No live database migration, paid provider requests, main integration or push. Local commit only.
