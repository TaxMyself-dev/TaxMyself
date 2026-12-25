import { UsersService } from './users.service';
import { User } from './user.entity';
import { ONBOARDING_IDENTITIES } from '../demo-data/onboarding/registration.fixture';

describe('onboarding fixture Drive isolation', () => {
  const previous = process.env.DB_DATABASE;
  afterEach(() => { if (previous === undefined) delete process.env.DB_DATABASE; else process.env.DB_DATABASE = previous; });
  it.each(['exempt', 'licensed'] as const)('never provisions real Drive for the pinned %s identity', async key => {
    process.env.DB_DATABASE = 'keepintax-dev';
    const fixture: any = { dataSource: { createQueryRunner: jest.fn() } };
    await UsersService.prototype.provisionDriveStructure.call(fixture, {
      firebaseId: `onboarding-demo-${key}-v1`, email: ONBOARDING_IDENTITIES[key].email,
    } as User);
    expect(fixture.dataSource.createQueryRunner).not.toHaveBeenCalled();
  });
  it('also suppresses background Drive repair for a production demo with inconsistent email', async () => {
    process.env.DB_DATABASE = 'keepintax-prod';
    const dataSource = { createQueryRunner: jest.fn() };
    await UsersService.prototype.provisionDriveStructure.call({ dataSource } as any, {
      firebaseId: 'onboarding-demo-exempt-v1', email: 'mismatch@example.invalid',
    } as User);
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
  });
  it('does not grant the exception to an ordinary UID with a demo-looking email', async () => {
    process.env.DB_DATABASE = 'keepintax-dev';
    const createQueryRunner = jest.fn(() => { throw Error('normal provisioning boundary'); });
    await expect(UsersService.prototype.provisionDriveStructure.call({dataSource:{createQueryRunner}} as any, {
      firebaseId:'ordinary-owner', email:ONBOARDING_IDENTITIES.exempt.email,
    } as User)).rejects.toThrow('normal provisioning boundary');
    expect(createQueryRunner).toHaveBeenCalled();
  });
});
