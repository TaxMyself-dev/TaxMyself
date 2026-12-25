import { DemoDataService } from './demo-data.service';
import { Business } from '../business/business.entity';
import { User } from '../users/user.entity';
import { OnboardingDemoConnections } from './onboarding/connection.service';
import { ONBOARDING_IDENTITIES, onboardingRegistration } from './onboarding/registration.fixture';
import { UserModuleSubscription } from '../users/user-module-subscription.entity';

describe('webinar reset inside the existing owner transaction', () => {
  afterEach(() => jest.restoreAllMocks());
  function fixture(key: 'exempt' | 'licensed', answering = false, integration = false) {
    const uid = 'onboarding-demo-' + key + '-v1';
    const businessNumber = ONBOARDING_IDENTITIES[key].id;
    const root = { id: 'owner:' + uid, owner_uid: uid, fixture_key: key, business_number: businessNumber };
    const m = {
      find: jest.fn(async entity => entity === Business ? [{ businessNumber, firebaseId: uid }] : []),
      findOne: jest.fn().mockResolvedValue(null),
      insert: jest.fn(),
      update: jest.fn(),
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      query: jest.fn(async (sql: string, _params: unknown[]) => {
        if (sql.includes('GET_LOCK')) return [{ acquired: 1 }];
        if (sql.includes('user_integrations')) return [{ count: Number(integration) }];
        if (sql.includes('SELECT c.id')) return [{ answering: Number(answering) }];
        return { affectedRows: 1 };
      }),
    };
    jest.spyOn(OnboardingDemoConnections.prototype, 'withOwner').mockImplementation(
      async (_req, work) => work(m as any, root as any, { firebaseId: uid } as any),
    );
    const service = new DemoDataService(null, null, null, null, null, null);
    return { m, uid, root, businessNumber, run: () => service.resetOnboardingDemo({} as any) };
  }
  it.each(['exempt', 'licensed'] as const)('retains %s identity, clears only own chats and starts a new generation', async key => {
    const { m, uid, root, businessNumber, run } = fixture(key);
    expect((await run()).dbRowsReset.chatConversations).toBe(1);
    for (const table of ['agent_memories', 'user_notifications', 'user_page_states'])
      expect(m.query).toHaveBeenCalledWith(expect.stringContaining(table), [uid, uid]);
    expect(m.query.mock.calls.some(([sql]) => sql.includes('agent_usage'))).toBe(false);
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining('DELETE c FROM agent_chat_conversations'),
      [uid, uid, businessNumber]);
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining('generation=generation+1, payload=?'),
      [JSON.stringify({ syntheticOpenBanking: true, fixtureVersion: 1 }), root.id, uid]);
    expect(m.update).toHaveBeenCalledWith(Business, { firebaseId: uid, businessNumber },
      { businessName: onboardingRegistration(key, 'not-a-login-credential').businesses[0].businessName });
    expect(m.update).toHaveBeenCalledWith(User, { firebaseId: uid }, expect.objectContaining({
      fName: key === 'licensed' ? 'תמר' : 'אמית',
      lName: key === 'licensed' ? 'כהן' : 'ברמן',
      hasOpenBanking: false,
    }));
    for (const entity of [User, Business, UserModuleSubscription])
      expect(m.delete).not.toHaveBeenCalledWith(entity, expect.anything());
  });
  it.each([
    [true, false, 'DEMO_CHAT_ACTIVE'],
    [false, true, 'DEMO_REAL_INTEGRATION_PRESENT'],
  ] as const)('rejects active chat=%s or real integration=%s before any deletion', async (answering, integration, code) => {
    const { m, run } = fixture('licensed', answering, integration);
    await expect(run()).rejects.toThrow(code);
    expect(m.query.mock.calls.some(([sql]) => /DELETE|^UPDATE/.test(sql))).toBe(false);
    expect(m.delete).not.toHaveBeenCalled();
    expect(m.query).toHaveBeenLastCalledWith('SELECT RELEASE_LOCK(?)', ['keepintax:auto-classification:v1']);
  });
});
