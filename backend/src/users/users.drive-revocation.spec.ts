import { UsersService } from './users.service';
import { User } from './user.entity';
import { ACQUIRE_DRIVE_LOCK } from './drive-provisioning-lock';

describe('Drive access revocation outcomes', () => {
  function subject() {
    const users = { findOne: jest.fn().mockResolvedValue({ driveFolderId: 'root' }) };
    const businesses = { find: jest.fn().mockResolvedValue([{ driveFolderId: 'business' }]) };
    const manager: any = { getRepository: (entity: unknown) => entity === User ? users : businesses };
    const service: any = Object.create(UsersService.prototype);
    service.logger = { warn: jest.fn() };
    service.allowedEmailsForFolder = jest.fn().mockResolvedValue(new Set());
    service.googleDriveService = { revokeFolderAccess: jest.fn().mockResolvedValue(false), listFolderPermissions: jest.fn().mockResolvedValue([]) };
    return { service, manager, users, businesses, remove: service.googleDriveService.revokeFolderAccess };
  }

  it('includes previously recorded folders and keeps failed removal pending', async () => {
    const { service, manager, remove } = subject();
    remove.mockImplementation(async folder => {
      if (folder === 'business') throw new Error('Unavailable');
      return false;
    });
    await expect(service.revokeAccountantDriveAccess('client', 'ACCOUNTANT@example.test', ['old-root', 'root'], manager))
      .resolves.toEqual({ folderIds: ['old-root', 'root', 'business'], pendingFolderIds: ['business'], retainedFolderIds: [] });
    expect(remove).toHaveBeenCalledWith('old-root', 'accountant@example.test');
  });

  it('preserves an independent entitlement and reports it instead of claiming no remaining access', async () => {
    const { service, manager, remove } = subject();
    service.allowedEmailsForFolder.mockImplementation(async folder =>
      new Set(folder === 'business' ? ['accountant@example.test'] : []));
    await expect(service.revokeAccountantDriveAccess('client', 'accountant@example.test', [], manager))
      .resolves.toEqual({ folderIds: ['root', 'business'], pendingFolderIds: [], retainedFolderIds: ['business'] });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('root', 'accountant@example.test');
  });

  it('cannot declare success for known folders without the recipient identity', async () => {
    const { service, manager, remove } = subject();
    const result = await service.revokeAccountantDriveAccess('client', '', [], manager);
    expect(result.pendingFolderIds).toEqual(['root', 'business']);
    expect(remove).not.toHaveBeenCalled();
  });

  it('keeps a folder pending when its other valid entitlements cannot be read', async () => {
    const { service, manager, remove } = subject();
    service.allowedEmailsForFolder.mockRejectedValue(new Error('Database unavailable'));
    const result = await service.revokeAccountantDriveAccess('client', 'accountant@example.test', [], manager);
    expect(result.pendingFolderIds).toEqual(['root', 'business']);
    expect(remove).not.toHaveBeenCalled();
  });

  it('does not share with a revoked recipient from a stale provisioning request', async () => {
    const user = { index: 1, firebaseId: 'client', email: 'owner@example.test' };
    const manager: any = { getRepository: () => ({ findOne: jest.fn().mockResolvedValue(user) }) };
    const runner = { manager, connect: jest.fn(), release: jest.fn(), query: jest.fn().mockResolvedValue([{ acquired: 1 }]) };
    const service: any = Object.create(UsersService.prototype);
    service.dataSource = { createQueryRunner: () => runner };
    service.getActiveAccountantEmailsForUser = jest.fn().mockResolvedValue(['remaining@example.test']);
    service.provisionDriveStructureUnlocked = jest.fn();
    await service.provisionDriveStructure(user, ['revoked@example.test', 'remaining@example.test']);
    expect(runner.query).toHaveBeenCalledWith(ACQUIRE_DRIVE_LOCK, ['client']);
    expect(service.getActiveAccountantEmailsForUser).toHaveBeenCalledWith('client', manager);
    expect(service.getActiveAccountantEmailsForUser.mock.invocationCallOrder[0])
      .toBeGreaterThan(runner.query.mock.invocationCallOrder[0]);
    expect(service.provisionDriveStructureUnlocked.mock.calls[0][1]).toEqual(['remaining@example.test']);
  });

  it('fresh inspection reports existing shares without removing them', async () => {
    const { service, manager, remove } = subject();
    service.googleDriveService.listFolderPermissions.mockResolvedValue([{ emailAddress: 'ACCOUNTANT@example.test', role: 'writer' }]);
    const result = await service.inspectAccountantDriveAccess('client', 'accountant@example.test', manager);
    expect(result.pendingFolderIds).toEqual(['root', 'business']);
    expect(remove).not.toHaveBeenCalled();
  });

  it('fresh inspection cannot confirm revocation if Drive cannot be read', async () => {
    const { service, manager, remove } = subject();
    service.googleDriveService.listFolderPermissions.mockRejectedValue(new Error('Unavailable'));
    const result = await service.inspectAccountantDriveAccess('client', 'accountant@example.test', manager);
    expect(result.pendingFolderIds).toEqual(['root', 'business']);
    expect(remove).not.toHaveBeenCalled();
  });
});
