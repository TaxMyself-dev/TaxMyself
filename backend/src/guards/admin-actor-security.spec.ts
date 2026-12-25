import { UsersController } from '../users/users.controller';
import { FeezbackController } from '../feezback/feezback.controller';
import { TransactionsController } from '../transactions/transactions.controller';
import { DemoDataController } from '../demo-data/demo-data.controller';

describe('legacy administrator routes use the verified actor', () => {
  const cases: Array<[string, any, string, (controller: any, request: any) => Promise<any>]> = [
    ['user list', UsersController, 'userService', (c, r) => c.getAllUsers(r)],
    ['Drive share audit', UsersController, 'userService', (c, r) => c.auditDriveShares(r, 'true')],
    ['banking diagnostics', FeezbackController, 'usersService', (c, r) => c.debugToken(r, 'target')],
    ['banking date pull', FeezbackController, 'usersService', (c, r) => c.getAdminUserTransactions(r, {})],
    ['banking account read', FeezbackController, 'usersService', (c, r) => c.adminGetAccountsAndCards(r, 'target')],
    ['banking refresh', FeezbackController, 'usersService', (c, r) => c.adminRefreshUserSources(r, 'target')],
    ['banking source pull', FeezbackController, 'usersService', (c, r) => c.adminPullSource(r, 'target', {})],
    ['cache clear', TransactionsController, 'usersService', (c, r) => c.adminClearUserCache(r, 'target')],
    ['demo access', DemoDataController, 'usersService', (c, r) => c.listProfiles(r)],
  ];

  it.each(cases)('%s denies a non-admin delegated to an admin account', async (_name, Controller, dependency, invoke) => {
    const controller = Object.create(Controller.prototype);
    const isAdmin = jest.fn(async uid => uid === 'admin-owner');
    controller[dependency] = { isAdmin };
    const request = { user: { actorFirebaseId: 'accountant', firebaseId: 'admin-owner', role: 'agent' } };
    await expect(invoke(controller, request)).rejects.toMatchObject({ status: 403 });
    expect(isAdmin).toHaveBeenCalledWith('accountant');
  });

  it('still permits the real admin while viewing an ordinary client', async () => {
    const users = { isAdmin: jest.fn(async uid => uid === 'admin'), getAllUsers: jest.fn().mockResolvedValue([]) };
    const controller = Object.create(UsersController.prototype);
    controller.userService = users;
    await expect(controller.getAllUsers({ user: { actorFirebaseId: 'admin', firebaseId: 'client', role: 'agent' } }))
      .resolves.toEqual([]);
    expect(users.getAllUsers).toHaveBeenCalledTimes(1);
  });
});
