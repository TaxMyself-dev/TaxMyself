import { FeezbackAuthService } from './feezback-auth.service';
import { FeezbackApiService } from '../api/feezback-api.service';
import { feezbackSub } from '../utils/feezback-identity';

describe('webinar Feezback isolation for direct calls and retries', () => {
  it.each(['onboarding-demo-exempt-v1', 'onboarding-demo-licensed-v1'])(
    'never signs or sends consent and provider token requests for %s', async uid => {
      const http = { post: jest.fn() };
      const signer = { generateAccessToken: jest.fn(), generateConsentJwt: jest.fn() };
      const auth = new FeezbackAuthService(http as any, signer as any);
      const api = new FeezbackApiService(http as any, auth, signer as any);
      for (const spouse of [true, false]) {
        await expect(api.createConsentLink(uid, spouse)).rejects.toThrow('SYNTHETIC_OPEN_BANKING');
        await expect(auth.getAuthHeaders(feezbackSub(uid, spouse))).rejects.toThrow('SYNTHETIC_OPEN_BANKING');
      }
      expect(signer.generateAccessToken).not.toHaveBeenCalled();
      expect(signer.generateConsentJwt).not.toHaveBeenCalled();
      expect(http.post).not.toHaveBeenCalled();
    });
});
