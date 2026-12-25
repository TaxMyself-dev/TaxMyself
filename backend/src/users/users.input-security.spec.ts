import { UsersService } from './users.service';
import { User } from './user.entity';
import { Business } from '../business/business.entity';
import { Child } from './child.entity';
import { BusinessProprietorRole, BusinessType, UserRole } from '../enum';

describe('untrusted user input persistence', () => {
  it('checks revoked/disabled accounts on the legacy invitation authentication path', async () => {
    const service: any = Object.create(UsersService.prototype);
    const verifyIdToken = jest.fn().mockResolvedValue({ uid: 'owner' });
    service.firebaseAuth = { verifyIdToken };
    await expect(service.getFirbsaeIdByToken('test-token')).resolves.toBe('owner');
    expect(verifyIdToken).toHaveBeenCalledWith('test-token', true);
    verifyIdToken.mockRejectedValue(new Error('revoked'));
    await expect(service.getFirbsaeIdByToken('test-token')).rejects.toMatchObject({ status: 401 });
  });
  it('preserves identity, roles and integration state while saving ordinary profile fields', async () => {
    const existing: any = {
      index: 10, firebaseId: 'owner', role: [UserRole.REGULAR], fName: 'Before',
      driveFolderId: 'private-root', referralCode: null, hasOpenBanking: true,
      isCompany: false, createdAt: 'original-date',
    };
    const service: any = Object.create(UsersService.prototype);
    service.user_repo = { findOneBy: jest.fn().mockResolvedValue(existing), save: jest.fn(async value => value) };
    await service.updateUser('owner', {
      index: 999, firebaseId: 'another-user', role: [UserRole.ADMIN], fName: 'After',
      driveFolderId: 'another-root', referralCode: 'forged', hasOpenBanking: false,
      isCompany: true, createdAt: 'changed-date', spouseFName: 'Spouse',
    });
    expect(existing).toEqual({
      index: 10, firebaseId: 'owner', role: [UserRole.REGULAR], fName: 'After',
      driveFolderId: 'private-root', referralCode: null, hasOpenBanking: true,
      isCompany: false, createdAt: 'original-date', spouseFName: 'Spouse',
    });
    expect(service.user_repo.findOneBy).toHaveBeenCalledWith({ firebaseId: 'owner' });
  });

  it('creates new rows only, ignoring nested keys, storage pointers and spouse identity overrides', async () => {
    const repository = () => ({ create: jest.fn(value => ({ ...value })), save: jest.fn(async value => value), findOne: jest.fn().mockResolvedValue(null) });
    const users = repository(), businesses = repository(), children = repository();
    const manager = { getRepository: (entity: unknown) => entity === User ? users : entity === Business ? businesses : children };
    const service: any = Object.create(UsersService.prototype);
    service.dataSource = { transaction: jest.fn(callback => callback(manager)) };
    service.ensureTrialSubscription = jest.fn().mockResolvedValue(undefined);
    service.provisionDriveStructure = jest.fn().mockResolvedValue(undefined);
    const dto = {
      personal: { firebaseId: 'verified-owner', email: 'owner@example.com', isCompany: true, fName: 'Company', index: 99, driveFolderId: 'other-root', password: 'never-persist' },
      spouse: { firebaseId: 'victim', email: 'other@example.com', index: 88, role: [UserRole.ADMIN], driveFolderId: 'other-root', spouseFName: 'Spouse' },
      children: { childrenArray: [{ index: 77, parentUserID: 'victim', childFName: 'Child' }] },
      business: { businessArray: [{ id: 66, firebaseId: 'victim', businessName: 'Company', businessType: BusinessType.LIMITED_COMPANY,
        proprietorRole: BusinessProprietorRole.PRIMARY, driveFolderId: 'other-root', shaamAccessToken: 'test-only' }] },
    };
    await service.signup(dto);
    const user = users.create.mock.calls[0][0];
    expect(user).toMatchObject({ firebaseId: 'verified-owner', email: 'owner@example.com', role: [UserRole.REGULAR], spouseFName: 'Spouse' });
    for (const key of ['index', 'driveFolderId', 'password']) expect(user).not.toHaveProperty(key);
    const business = businesses.create.mock.calls[0][0];
    expect(business).toMatchObject({ firebaseId: 'verified-owner', businessName: 'Company' });
    for (const key of ['id', 'driveFolderId', 'shaamAccessToken']) expect(business).not.toHaveProperty(key);
    expect(children.create).toHaveBeenCalledWith({ childFName: 'Child', parentUserID: 'verified-owner' });
  });
});
