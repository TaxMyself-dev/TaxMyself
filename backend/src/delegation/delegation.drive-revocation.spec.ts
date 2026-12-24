import { ConflictException, NotFoundException } from '@nestjs/common';
import { DelegationService } from './delegation.service';
import { Delegation, DelegationStatus, DelegationScope } from './delegation.entity';
import type { DriveAccessRevocationResult } from '../users/users.service';

describe('schema-free delegation and Drive revocation', () => {
  const verified: DriveAccessRevocationResult = { folderIds: ['root'], pendingFolderIds: [], retainedFolderIds: [] };
  function subject(initial = DelegationStatus.ACTIVE) {
    const row = { id: 42, userId: 'owner', agentId: 'accountant', status: initial, scopes: [DelegationScope.DOCUMENTS_READ] };
    const matches = (where: any) => Object.entries(where).every(([key, value]) => (row as any)[key] === value);
    const repository = {
      findOne: jest.fn(async ({ where }) => matches(where) ? row : null),
      find: jest.fn(async () => [row]),
      update: jest.fn(async (where, changes) => {
        if (!matches(where)) return { affected: 0 };
        Object.assign(row, changes); return { affected: 1 };
      }),
      remove: jest.fn(), save: jest.fn(), create: jest.fn(x => x),
    };
    const agent = { firebaseId: 'accountant', email: 'accountant@example.test', fName: 'Accountant', lName: '' };
    const userRepo = { find: jest.fn(async () => [agent]), findOne: jest.fn(async () => agent) };
    const runner = { connect: jest.fn(), release: jest.fn(), query: jest.fn().mockResolvedValue([{ acquired: 1 }]),
      manager: { getRepository: (entity: unknown) => entity === Delegation ? repository : userRepo } };
    const usersService = { revokeAccountantDriveAccess: jest.fn().mockResolvedValue(verified), inspectAccountantDriveAccess: jest.fn().mockResolvedValue(verified) };
    const service: DelegationService = Object.assign(Object.create(DelegationService.prototype), {
      delegationRepository: repository, userRepository: userRepo, usersService,
      dataSource: { createQueryRunner: () => runner },
    });
    return { service, row, repository, userRepo, runner, usersService };
  }

  it('persists local denial before the Drive request completes', async () => {
    const s = subject();
    let start!: () => void;
    const started = new Promise<void>(resolve => { start = resolve; });
    let finish!: (value: DriveAccessRevocationResult) => void;
    s.usersService.revokeAccountantDriveAccess.mockImplementation(() => {
      start(); return new Promise(resolve => { finish = resolve; });
    });
    const pending = s.service.revokeDelegation('owner', 42);
    await started;
    expect(s.row.status).toBe(DelegationStatus.REVOKED);
    finish({ ...verified, pendingFolderIds: ['root'] });
    await expect(pending).resolves.toMatchObject({ status: 'REVOKED', driveStatus: 'PENDING' });
    expect(s.repository.remove).not.toHaveBeenCalled();
  });

  it('keeps a failed removal retryable without changing schema or reactivating the grant', async () => {
    const s = subject();
    s.usersService.revokeAccountantDriveAccess.mockRejectedValueOnce(new Error('Unavailable'));
    await expect(s.service.revokeDelegation('owner', 42)).resolves.toMatchObject({ driveStatus: 'PENDING' });
    await expect(s.service.revokeDelegation('owner', 42, true)).resolves.toMatchObject({ driveStatus: 'COMPLETE' });
    expect(s.repository.update).toHaveBeenCalledTimes(1);
    expect(s.row.status).toBe(DelegationStatus.REVOKED);
  });

  it('does not change Drive if persisting the local revoke fails', async () => {
    const s = subject();
    s.repository.update.mockRejectedValue(new Error('Database write failed'));
    await expect(s.service.revokeDelegation('owner', 42)).rejects.toThrow();
    expect(s.usersService.revokeAccountantDriveAccess).not.toHaveBeenCalled();
  });

  it('rejects a different owner and an active-grant retry before any write or provider call', async () => {
    const s = subject();
    await expect(s.service.revokeDelegation('stranger', 42)).rejects.toThrow(NotFoundException);
    await expect(s.service.revokeDelegation('owner', 42, true)).rejects.toThrow(ConflictException);
    expect(s.repository.update).not.toHaveBeenCalled();
    expect(s.usersService.revokeAccountantDriveAccess).not.toHaveBeenCalled();
  });

  it('rejects an old retry when a new owner grant wins the provisioning lock', async () => {
    const s = subject(DelegationStatus.REVOKED);
    s.runner.query.mockImplementation(async () => {
      s.row.status = DelegationStatus.ACTIVE; return [{ acquired: 1 }];
    });
    await expect(s.service.revokeDelegation('owner', 42, true)).rejects.toThrow(ConflictException);
    expect(s.usersService.revokeAccountantDriveAccess).not.toHaveBeenCalled();
  });

  it('reads revoked Drive status afresh on every list request without removing access', async () => {
    const s = subject(DelegationStatus.REVOKED);
    s.usersService.inspectAccountantDriveAccess.mockRejectedValueOnce(new Error('Unreadable'));
    const first = await s.service.getDelegationsForOwner('owner');
    expect(first[0]).toMatchObject({ id: 42, status: 'REVOKED', driveStatus: 'PENDING' });
    const next = await s.service.getDelegationsForOwner('owner');
    expect(next[0].driveStatus).toBe('COMPLETE');
    expect(s.usersService.inspectAccountantDriveAccess).toHaveBeenCalledTimes(2);
    expect(s.usersService.revokeAccountantDriveAccess).not.toHaveBeenCalled();
    expect(s.repository.update).not.toHaveBeenCalled();
    expect(JSON.stringify(next)).not.toContain('root');
  });

  it('does not inspect or revoke Drive for an active listing', async () => {
    const s = subject();
    expect((await s.service.getDelegationsForOwner('owner'))[0].driveStatus).toBe('NOT_CHECKED');
    expect(s.usersService.inspectAccountantDriveAccess).not.toHaveBeenCalled();
    expect(s.usersService.revokeAccountantDriveAccess).not.toHaveBeenCalled();
  });

  it('reports retained independent access and partial failures truthfully', async () => {
    const s = subject();
    s.usersService.revokeAccountantDriveAccess.mockResolvedValue({ ...verified, retainedFolderIds: ['shared'], pendingFolderIds: ['root'] });
    await expect(s.service.revokeDelegation('owner', 42)).resolves.toMatchObject({ driveStatus: 'PENDING', retainedAccess: true });
    s.usersService.revokeAccountantDriveAccess.mockResolvedValue({ ...verified, retainedFolderIds: ['shared'] });
    await expect(s.service.revokeDelegation('owner', 42, true)).resolves.toMatchObject({ driveStatus: 'RETAINED', retainedAccess: true });
  });

  it('accountant removal retains the same retry anchor and cannot remove someone else’s client link', async () => {
    const s = subject();
    await expect(s.service.deleteClientByAccountant('stranger', 'owner')).rejects.toThrow(NotFoundException);
    await expect(s.service.deleteClientByAccountant('accountant', 'owner')).resolves.toMatchObject({ id: 42, status: 'REVOKED' });
    expect(s.repository.remove).not.toHaveBeenCalled();
  });

  it('allows renewal only through a new owner consent action and blocks old Drive retries afterward', async () => {
    const s = subject(DelegationStatus.REVOKED);
    await s.service.consentToReferral('owner', 'existing-referral-code');
    expect(s.row.status).toBe(DelegationStatus.ACTIVE);
    expect(s.row.scopes).toContain(DelegationScope.EXPENSES_APPROVE);
    await expect(s.service.revokeDelegation('owner', 42, true)).rejects.toThrow(ConflictException);
    expect(s.usersService.revokeAccountantDriveAccess).not.toHaveBeenCalled();
  });
});
