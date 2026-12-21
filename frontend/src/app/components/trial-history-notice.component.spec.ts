import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BillingStateService } from '../services/billing-state.service';
import { TrialHistoryNoticeComponent } from './trial-history-notice.component';

describe('Trial history notice', () => {
  for (const status of ['TRIAL', 'ACTIVE']) {
    it('only offers more history on a wider trial report for ' + status, () => {
      TestBed.configureTestingModule({providers: [provideRouter([]), {provide: BillingStateService,
        useValue: {effectiveStatus: () => status, hasBillingOverride: () => false, billingState: () => ({})}}]});
      const fixture = TestBed.createComponent(TrialHistoryNoticeComponent);
      fixture.componentRef.setInput('kind', 'flow');
      fixture.componentRef.setInput('start', new Date());
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('a')).toBeNull();
      fixture.componentRef.setInput('start', new Date(2020, 0, 1));
      fixture.detectChanges();
      expect(!!fixture.nativeElement.querySelector('a')).toBe(status === 'TRIAL');
    });
  }
});
