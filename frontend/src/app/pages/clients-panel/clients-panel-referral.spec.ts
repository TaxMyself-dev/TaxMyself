import { signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ClientPanelPage } from './clients-panel.page';

describe('client onboarding through the existing referral link', () => {
  function subject() {
    const page: any = Object.create(ClientPanelPage.prototype);
    page.loadingReferralLink = signal(false);
    page.referralLink = signal<string | null>(null);
    page.referralService = { getMyReferralCode: jasmine.createSpy('getMyReferralCode') };
    return page;
  }

  it('loads the existing referral link once while a request is pending', () => {
    const page = subject();
    const response = new Subject<{ code: string; link: string }>();
    page.referralService.getMyReferralCode.and.returnValue(response);
    page.fetchReferralLink();
    page.fetchReferralLink();
    expect(page.referralService.getMyReferralCode).toHaveBeenCalledTimes(1);
    expect(page.loadingReferralLink()).toBeTrue();
    response.next({ code: 'accountant-code', link: 'https://example.test/register?ref=accountant-code' });
    response.complete();
    expect(page.referralLink()).toBe('https://example.test/register?ref=accountant-code');
    expect(page.loadingReferralLink()).toBeFalse();
  });

  it('discards a stale link on failure and allows retry', () => {
    spyOn(console, 'error');
    const page = subject();
    page.referralLink.set('https://example.test/register?ref=stale');
    const failed = new Subject();
    const retried = new Subject();
    page.referralService.getMyReferralCode.and.returnValues(failed, retried);
    page.fetchReferralLink();
    expect(page.referralLink()).toBeNull();
    failed.error(new Error('Unavailable'));
    expect(page.loadingReferralLink()).toBeFalse();
    page.fetchReferralLink();
    retried.next({ code: 'current', link: 'https://example.test/register?ref=current' });
    retried.complete();
    expect(page.referralLink()).toBe('https://example.test/register?ref=current');
    expect(page.referralService.getMyReferralCode).toHaveBeenCalledTimes(2);
  });
});
