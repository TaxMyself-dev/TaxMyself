// Isolate the store unit: no live Nest billing/PDF module graph is used here.
jest.mock('../agent-harness/agent-domain.service', () => ({
  AgentDomainService: class {},
}));
import { OnboardingService } from './onboarding.service';
const user: any = {
  actorFirebaseId: 'owner',
  firebaseId: 'owner',
  businessNumber: null,
  delegationScopes: [],
  isDelegatedAccess: false,
  isAdminImpersonation: false,
};
describe('approved onboarding summary', () => {
  let service: OnboardingService, db: any, queries: jest.Mock;
  beforeEach(() => {
    queries = jest.fn(async (sql: string) =>
      sql.startsWith('SELECT * FROM agent_onboarding_profiles')
        ? [
            { id: 'person', scope_key: '', version: 2, field_states: {} },
            { id: 'business', scope_key: '111', version: 3, field_states: {} },
          ]
        : [],
    );
    db = {
      transaction: jest.fn(async (work: any) => work({ query: queries })),
    };
    service = new OnboardingService(db, {
      ownerBusinesses: jest.fn().mockResolvedValue([{ businessNumber: '111' }]),
    } as any);
    jest.spyOn(service, 'read').mockResolvedValue({
      businessNumber: '111',
      story: { approved: 'ערוך' },
    } as any);
  });
  const body = () => ({
    businessNumber: '111',
    version: { person: 2, business: 3 },
    summary: ' סיכום ערוך ',
  });
  it('saves exact approved text atomically without replacing canonical facts', async () => {
    await service.saveSummary(user, body());
    expect(db.transaction).toHaveBeenCalledTimes(1);
    const statements = queries.mock.calls.map(([sql]) => sql);
    expect(statements[0]).toContain('FOR UPDATE');
    const version = queries.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO agent_onboarding_summaries'),
    );
    expect(version[1]).toEqual([
      expect.any(String),
      'owner',
      '111',
      2,
      3,
      'סיכום ערוך',
    ]);
    expect(
      statements.some((sql) => sql.includes('UPDATE agent_onboarding_facts')),
    ).toBe(false);
    expect(statements.some((sql) => sql.includes('SET story='))).toBe(false);
    expect(statements.some((sql) => sql.includes('version=version+1'))).toBe(
      false,
    );
    expect(
      statements.some((sql) => sql.includes('agent_onboarding_story_versions')),
    ).toBe(false);
    expect(service.read).toHaveBeenCalledWith(user, '111');
  });
  it('rejects stale personal or business versions before any write', async () => {
    await expect(
      service.saveSummary(user, {
        ...body(),
        version: { person: 1, business: 3 },
      }),
    ).rejects.toThrow();
    expect(
      queries.mock.calls.some(
        ([sql]) => sql.startsWith('INSERT') || sql.startsWith('UPDATE'),
      ),
    ).toBe(false);
  });
  it('rejects delegates, foreign businesses and empty summaries', async () => {
    await expect(
      service.saveSummary({ ...user, isDelegatedAccess: true }, body()),
    ).rejects.toThrow();
    await expect(
      service.saveSummary(user, { ...body(), businessNumber: '999' }),
    ).rejects.toThrow();
    await expect(
      service.saveSummary(user, { ...body(), summary: '  ' }),
    ).rejects.toThrow();
    expect(db.transaction).not.toHaveBeenCalled();
  });
});
