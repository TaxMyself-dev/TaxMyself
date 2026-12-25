import { firstValueFrom, of } from 'rxjs';
import { MyPermissionsService, OwnerPermission } from './my-permissions.service';

describe('permission lists used to determine accountant presence', () => {
  const active = { id: 1, status: 'ACTIVE' } as OwnerPermission;
  const revoked = { id: 2, status: 'REVOKED', driveStatus: 'PENDING' } as OwnerPermission;
  const serviceFor = (rows: OwnerPermission[]) =>
    new MyPermissionsService({ get: () => of(rows) } as any);

  it('does not count a revoked accountant while Drive cleanup is pending', async () => {
    expect(await firstValueFrom(serviceFor([revoked]).getMyPermissions())).toEqual([]);
  });

  it('keeps another active accountant after one grant is revoked', async () => {
    expect(await firstValueFrom(serviceFor([revoked, active]).getMyPermissions())).toEqual([active]);
  });

  it('returns revoked rows only when permission management requests history', async () => {
    const rows = [revoked, active];
    const service = serviceFor(rows);
    expect(await firstValueFrom(service.getMyPermissions(true))).toEqual(rows);
    expect(await firstValueFrom(service.getMyPermissions())).toEqual([active]);
    expect(rows.length).toBe(2);
  });

  it('preserves active-only responses from the previous backend during rollout', async () => {
    const legacy = { id: 3, agentId: 'accountant' } as OwnerPermission;
    expect(await firstValueFrom(serviceFor([legacy]).getMyPermissions())).toEqual([legacy]);
  });
});
