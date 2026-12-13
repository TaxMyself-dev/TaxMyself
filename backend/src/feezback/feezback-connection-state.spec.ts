import { bankingRevision } from './banking-source-updates';
import { FeezbackService } from './feezback.service';

describe('Feezback persisted connection state', () => {
  let api: any, users: any, enrollment: any, billing: any, service: FeezbackService, user: any;
  beforeEach(() => {
    user = { firebaseId: 'owner', hasOpenBanking: false };
    api = { getUserAccounts: jest.fn().mockResolvedValue({ accounts: [] }),
      getUserCards: jest.fn().mockResolvedValue({ cards: [] }),
      getUserConsents: jest.fn().mockResolvedValue({ consents: [{ resourceId: 'c1', consentStatus: 'valid' }] }) };
    users = { findOne: jest.fn().mockResolvedValue(user), update: jest.fn(async (_where, patch) => Object.assign(user, patch)) };
    enrollment = { connectionVerified: jest.fn().mockResolvedValue(undefined) };
    billing = { autoUpgradeReferralOpenBankingIfEligible: jest.fn() };
    service = new FeezbackService({} as any, { getTppId: () => 'tpp' } as any, api, {} as any, {} as any,
      { getSourceResults: jest.fn().mockResolvedValue([]), getSyncState: jest.fn().mockResolvedValue(null), recordSourcesRefreshResult: jest.fn(async (_id, _observedAt, state) => {
          if (state.connected || state.complete) await users.update({firebaseId:'owner'}, {hasOpenBanking:state.connected});
          return true;
        }),
        reconcileSourceConsents: jest.fn().mockResolvedValue(undefined), markSourcesRefreshed: jest.fn().mockResolvedValue(undefined) } as any, users,
      { find: jest.fn().mockResolvedValue([]) } as any,
      billing,
      { sendMail: jest.fn().mockResolvedValue(undefined) } as any, enrollment);
    (service as any).upsertSources = jest.fn().mockResolvedValue(undefined);
    (service as any).prePopulateSourceResults = jest.fn().mockResolvedValue(undefined);
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());
  it('publishes only after discovery persistence completes',async()=>{
    let release:()=>void;const saved=new Promise<void>(resolve=>{release=resolve;});
    (service as any).prePopulateSourceResults.mockImplementation(()=>saved);
    const before=bankingRevision('owner');const refresh=service.refreshUserSources('owner','UserDataIsAvailable');
    await Promise.resolve();expect(bankingRevision('owner')).toBe(before);
    release();await refresh;expect(bankingRevision('owner')).not.toBe(before);
  });
  it('does not publish success when discovery fails',async()=>{
    const before=bankingRevision('owner');api.getUserCards.mockRejectedValue(Error('offline'));
    await expect(service.refreshUserSources('owner','UserDataIsAvailable')).rejects.toThrow();
    expect(bankingRevision('owner')).toBe(before);
  });
  it('never invokes legacy plan changes on repeated verified discovery', async () => {
      api.getUserAccounts.mockResolvedValue({ accounts: [{ iban: 'IL1234567', resourceId: 'bank1', consentId: 'c1' }] });
      await service.refreshUserSources('owner', 'UserDataIsAvailable');
      await service.refreshUserSources('owner', 'DataRefreshComplete');
      expect(user.hasOpenBanking).toBe(true);
      expect(billing.autoUpgradeReferralOpenBankingIfEligible).not.toHaveBeenCalled();
      expect(enrollment.connectionVerified).toHaveBeenCalledTimes(2);
    });
  it('does not connect or arm billing on successful but empty responses', async () => {
    await service.refreshUserSources('owner', 'test'); expect(user.hasOpenBanking).toBe(false);
    expect(enrollment.connectionVerified).not.toHaveBeenCalled();
  });
  it('persists and arms only a source linked to a valid consent', async () => {
    api.getUserAccounts.mockResolvedValue({ accounts: [{ iban: 'IL1234567', resourceId: 'bank1', consentId: 'c1' }] });
    await service.refreshUserSources('owner', 'test'); expect(user.hasOpenBanking).toBe(true);
    expect(enrollment.connectionVerified).toHaveBeenCalledWith('owner');
  });
  it('clears a connection when complete reads prove the last consent invalid', async () => {
    user.hasOpenBanking = true;
    api.getUserConsents.mockResolvedValue({ consents: [{ resourceId: 'c1', consentStatus: 'revoked' }] });
    api.getUserAccounts.mockResolvedValue({ accounts: [{ iban: 'IL1234567', resourceId: 'bank1', consentId: 'c1' }] });
    await service.refreshUserSources('owner', 'test'); expect(user.hasOpenBanking).toBe(false);
    expect(enrollment.connectionVerified).not.toHaveBeenCalled();
  });
  it('preserves connection on a partial provider failure with no positive proof', async () => {
    user.hasOpenBanking = true; api.getUserCards.mockRejectedValue(Error('unavailable'));
    await expect(service.refreshUserSources('owner', 'test')).rejects.toThrow('OB-01'); expect(user.hasOpenBanking).toBe(true);
    expect(users.update).not.toHaveBeenCalled();
  });
  it('preserves connection if consent verification fails', async () => {
    user.hasOpenBanking = true; api.getUserConsents.mockRejectedValue(Error('unavailable'));
    await expect(service.refreshUserSources('owner', 'test')).rejects.toThrow('OB-01');
    expect(user.hasOpenBanking).toBe(true); expect(enrollment.connectionVerified).not.toHaveBeenCalled();
  });
  it('late data-ready webhook cannot restore a terminated consent from stale provider sources', async () => {
    user.hasOpenBanking = false;
    api.getUserConsents.mockResolvedValue({ consents: [{ resourceId: 'c1', consentStatus: 'terminatedByTpp' }] });
    api.getUserAccounts.mockResolvedValue({ accounts: [{ iban: 'IL1234567', resourceId: 'bank1', consentId: 'c1' }] });
    await service.refreshUserSources('owner', 'UserDataIsAvailable');
    expect((service as any).prePopulateSourceResults).toHaveBeenCalledWith('owner', [], [], expect.any(Date));
    expect(user.hasOpenBanking).toBe(false);
    expect(enrollment.connectionVerified).not.toHaveBeenCalled();
  });

  it('late shared-consent discovery keeps bank and card retry pointers on the remaining valid permission', async () => {
    const bank = { iban: 'IL1234567', resourceId: 'bank1', consentId: 'c1',
      relatedConsents: [{ resourceId: 'pending' }, { resourceId: 'c2' }] };
    const card = { maskedPan: '1234', resourceId: 'card1', consentId: 'c1',
      relatedConsents: [{ resourceId: 'expired' }, { resourceId: 'c2' }] };
    api.getUserConsents.mockResolvedValue({ consents: [
      { resourceId: 'c1', consentStatus: 'terminatedByTpp' },
      { resourceId: 'pending', consentStatus: 'received' },
      { resourceId: 'expired', consentStatus: 'valid', validUntil: '2000-01-01' },
      { resourceId: 'c2', consentStatus: 'valid' },
    ] });
    api.getUserAccounts.mockResolvedValue({ accounts: [bank] });
    api.getUserCards.mockResolvedValue({ cards: [card] });
    await service.refreshUserSources('owner', 'UserDataIsAvailable');
    expect((service as any).prePopulateSourceResults).toHaveBeenCalledWith('owner',
      [expect.objectContaining({ resourceId: 'bank1', consentId: 'c2' })],
      [expect.objectContaining({ resourceId: 'card1', consentId: 'c2' })], expect.any(Date));
    expect(user.hasOpenBanking).toBe(true);
    expect(bank.consentId).toBe('c1'); expect(card.consentId).toBe('c1');
  });

});
