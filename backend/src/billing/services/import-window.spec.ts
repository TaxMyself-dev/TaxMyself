import { BillingService } from './billing.service';
import { SubscriptionStatus } from '../enums/billing.enums';

describe('owner import dates', () => {
  afterEach(() => jest.useRealTimers());
  const service = (status: SubscriptionStatus, firstDay?: string) => Object.assign(Object.create(BillingService.prototype), {
    subscriptionRepo: {findOne: async () => ({status})},
    userRepo: {query: jest.fn(async () => firstDay ? [{firstDay}] : [])},
  });

  it('uses whole months until payment, including January in Israel', async () => {
    const owner = service(SubscriptionStatus.TRIAL, '2026-06-15');
    jest.useFakeTimers().setSystemTime(new Date('2026-12-22T12:00Z'));
    expect(await owner.importWindow('a')).toMatchObject({from:'2026-10-01',mailFrom:'2026-10-01'});
    jest.setSystemTime(new Date('2026-12-31T22:01Z'));
    expect(await owner.importWindow('a')).toMatchObject({from:'2026-11-01',mailFrom:'2026-11-01'});
    expect(owner.userRepo.query).not.toHaveBeenCalled();
  });

  it('fixes both lower bounds at first connection minus a year and advances only today', async () => {
    const owner = service(SubscriptionStatus.ACTIVE, '2026-06-15');
    jest.useFakeTimers().setSystemTime(new Date('2026-12-22T12:00Z'));
    expect(await owner.importWindow('a')).toEqual({from:'2025-06-15',mailFrom:'2025-06-15',to:'2026-12-22',trial:false});
    jest.setSystemTime(new Date('2028-01-02T12:00Z'));
    expect(await owner.importWindow('a')).toEqual({from:'2025-06-15',mailFrom:'2025-06-15',to:'2028-01-02',trial:false});
    expect(owner.userRepo.query).toHaveBeenCalledWith(expect.stringContaining('WHERE firebase_id = ?'), ['a']);
  });

  it('allows the recent window across January for a paid owner without a bank',async()=>{
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T22:01Z'));
    expect((await service(SubscriptionStatus.ACTIVE).importWindow('a')).mailFrom).toBe('2026-11-01');
  });
  it('preserves calendar-year mail access without a first bank connection', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-22T12:00Z'));
    expect((await service(SubscriptionStatus.ACTIVE).importWindow('a')).mailFrom).toBe('2026-01-01');
  });

  it('clamps leap day to February 28', async () => {
    expect((await service(SubscriptionStatus.ACTIVE,'2024-02-29').importWindow('a')).from).toBe('2023-02-28');
  });
});
