import * as jwt from 'jsonwebtoken';
import { FeezbackJwtService } from './feezback-jwt.service';
jest.mock('jsonwebtoken', () => ({ sign: jest.fn().mockReturnValue('signed-test-token') }));

describe('Feezback consent identity JWT', () => {
  let service: FeezbackJwtService;
  let findOne: jest.Mock;
  beforeEach(() => {
    jest.clearAllMocks();
    findOne = jest.fn().mockResolvedValue({ isCompany: false, id: 'primary-id', spouseId: 'spouse-id' });
    service = new FeezbackJwtService({ findOne } as any);
    jest.spyOn(service as any, 'getPrivateKey').mockReturnValue('mock-private-key');
  });
  it('preserves the primary SUB and personal identity', async () => {
    await service.generateConsentJwt('owner');
    expect(jwt.sign).toHaveBeenCalledWith(expect.objectContaining({ sub: 'owner_sub', flow: expect.objectContaining({
      userIdentifier: { type: 'ID', value: 'primary-id', editable: true }, context: 'owner_context',
    }) }), 'mock-private-key', { algorithm: 'RS512' });
  });
  it('sends an onboarding context within the provider limit and preserves the attempt in the return URL', async () => {
    const attempt = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const owner = 'x'.repeat(28);
    await service.generateConsentJwt(owner, false, attempt);
    const payload = (jwt.sign as jest.Mock).mock.calls[0][0];
    expect(payload.flow.context.length).toBeLessThanOrEqual(50);
    expect(payload.flow.context).not.toContain(owner);
    expect(new URL(payload.flow.redirects.success, 'https://test.invalid').searchParams.get('onboardingAttempt')).toBe(attempt);
  });

  it('reuses a fixed spouse SUB and pre-fills the spouse identity', async () => {
    await service.generateConsentJwt('owner', true); await service.generateConsentJwt('owner', true);
    expect(jwt.sign).toHaveBeenCalledTimes(2);
    for (const call of (jwt.sign as jest.Mock).mock.calls) {
      expect(call[0]).toEqual(expect.objectContaining({ sub: 'owner_sub_spouse', flow: expect.objectContaining({
        userIdentifier: { type: 'ID', value: 'spouse-id', editable: true },
      }) }));
    }
  });

  it.each([
    ['company without personal ID', true, null, false],
    ['partnership with legacy personal ID', true, 'legacy-id', false],
    ['company with spouse option', true, 'legacy-id', true],
    ['individual without personal ID', false, null, false],
    ['individual with empty personal ID', false, '', false],
    ['spouse without personal ID', false, 'primary-id', true],
  ])('omits optional identifiers for %s', async (_label, isCompany, id, spouse) => {
    findOne.mockResolvedValue({ isCompany, id, spouseId: null });
    await service.generateConsentJwt('owner', spouse as boolean);
    const payload = (jwt.sign as jest.Mock).mock.calls[0][0];
    const serialized = JSON.parse(JSON.stringify(payload));
    expect(serialized.flow).not.toHaveProperty('userIdentifier');
    expect(serialized.flow).not.toHaveProperty('corporateIdentifier');
    expect(serialized.flow.userWasAuthenticated).toBe(true);
    expect(serialized.sub).toBe(spouse ? 'owner_sub_spouse' : 'owner_sub');
    expect(jwt.sign).toHaveBeenCalledWith(payload, 'mock-private-key', { algorithm: 'RS512' });
  });
});
