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
  it.each(['http://localhost:4200', 'https://www.keepintax.co.il'])(
    'keeps the onboarding context and all redirect URLs within the Feezback limits for %s',
    async redirect => {
      const env = jest.replaceProperty(process, 'env', { ...process.env, FEEZBACK_REDIRECT: redirect });
      try {
        const attempt = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
        const owner = 'x'.repeat(28);
        await service.generateConsentJwt(owner, false, attempt);
        const payload = (jwt.sign as jest.Mock).mock.calls[0][0];
        expect(payload.flow.context.length).toBeLessThanOrEqual(50);
        expect(payload.flow.context).not.toContain(owner);
        for (const [name, status] of [['success', 'success'], ['failure', 'failure'], ['ttlExpired', 'failure']]) {
          const redirectUrl = payload.flow.redirects[name];
          expect(redirectUrl.length).toBeLessThanOrEqual(128);
          const url = new URL(redirectUrl);
          expect(url.origin).toBe(redirect);
          expect(url.pathname).toBe('/my-account');
          expect(Object.fromEntries(url.searchParams)).toEqual({ feezbackStatus: status, onboardingAttempt: attempt });
        }
      } finally {
        env.restore();
      }
    },
  );

  it('rejects overlong onboarding redirect configuration before signing', async () => {
    const redirect = 'https://' + 'a'.repeat(56) + '.example.test';
    const env = jest.replaceProperty(process, 'env', { ...process.env, FEEZBACK_REDIRECT: redirect });
    try {
      await expect(service.generateConsentJwt('owner', false, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'))
        .rejects.toThrow('Feezback onboarding redirect exceeds 128 characters');
      expect(jwt.sign).not.toHaveBeenCalled();
    } finally {
      env.restore();
    }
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
