import { GoogleDriveService } from './google-drive.service';

describe('verified Drive share removal', () => {
  const grant = { id: 'permission', emailAddress: 'Accountant@Example.test', role: 'writer' };
  function subject() {
    const service: any = Object.create(GoogleDriveService.prototype);
    service.logger = { log: jest.fn(), error: jest.fn() };
    const remove = jest.fn().mockResolvedValue(undefined);
    service.getDrive = () => ({ drive: { permissions: { delete: remove } } });
    service.listFolderPermissions = jest.fn();
    return { service, remove, list: service.listFolderPermissions };
  }
  it('removes all matching grants and verifies absence without removing another recipient', async () => {
    const { service, remove, list } = subject();
    list.mockResolvedValueOnce([grant, { ...grant, id: 'duplicate' }, { ...grant, id: 'other', emailAddress: 'other@example.test' }])
      .mockResolvedValueOnce([{ ...grant, id: 'other', emailAddress: 'other@example.test' }]);
    await expect(service.revokeFolderAccess('folder', 'accountant@example.test')).resolves.toBe(true);
    expect(remove.mock.calls.map(([arg]) => arg.permissionId)).toEqual(['permission', 'duplicate']);
    expect(list).toHaveBeenCalledTimes(2);
  });
  it('treats a verified absent share as idempotent success', async () => {
    const { service, remove, list } = subject();
    list.mockResolvedValue([]);
    await expect(service.revokeFolderAccess('folder', 'accountant@example.test')).resolves.toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });
  it('does not interpret an unreadable folder as successful revocation', async () => {
    const { service, list } = subject();
    list.mockRejectedValue({ code: 404 });
    await expect(service.revokeFolderAccess('folder', 'accountant@example.test')).rejects.toThrow();
  });
  it('accepts a concurrent permission deletion only after verifying absence', async () => {
    const { service, remove, list } = subject();
    list.mockResolvedValueOnce([grant]).mockResolvedValueOnce([]);
    remove.mockRejectedValue({ code: 404 });
    await expect(service.revokeFolderAccess('folder', 'accountant@example.test')).resolves.toBe(true);
  });
  it('keeps a deletion pending while the permission is still visible', async () => {
    const { service, list } = subject();
    list.mockResolvedValue([grant]);
    await expect(service.revokeFolderAccess('folder', 'accountant@example.test')).rejects.toThrow();
  });
  it('never deletes ownership or reports it as revoked', async () => {
    const { service, remove, list } = subject();
    list.mockResolvedValue([{ ...grant, role: 'owner' }]);
    await expect(service.revokeFolderAccess('folder', 'accountant@example.test')).rejects.toThrow();
    expect(remove).not.toHaveBeenCalled();
  });
});
