import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { MessageService } from 'primeng/api';
import { of } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { GenericService } from '../../services/generic.service';
import { LedgerReportPageModule } from './ledger-report.module';
import { LedgerReportPage } from './ledger-report.page';
import { LedgerReportService } from './ledger-report.service';

describe('Ledger manual entry dialog', () => {
  it('fits narrow screens and scrolls to the actions after adding a second entry', async () => {
    const html = document.documentElement;
    const hydrated = html.classList.contains('hydrated');
    html.classList.add('hydrated');
    try {
      TestBed.configureTestingModule({
        imports: [LedgerReportPageModule, NoopAnimationsModule],
        providers: [
          provideRouter([]), providePrimeNG({ theme: { preset: Aura } }), MessageService,
          { provide: GenericService, useValue: { businesses: signal([]), isMobile: signal(true) } },
          { provide: AuthService, useValue: {} },
          { provide: LedgerReportService, useValue: { getLedgerEntryAccounts: () => of([]) } },
        ],
      });
      spyOn(LedgerReportPage.prototype, 'ngOnInit').and.stub();
      const fixture = TestBed.createComponent(LedgerReportPage);
      const root: HTMLElement = fixture.nativeElement;
      fixture.detectChanges();
      root.querySelector<HTMLButtonElement>('button[title="הזן פקודת יומן"]')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      const dialog = root.querySelector<HTMLElement>('[role="dialog"]')!;
      const body = dialog.querySelector<HTMLElement>('.p-dialog-content')!;
      dialog.style.maxHeight = '500px';
      dialog.querySelector<HTMLButtonElement>('.je-add-card')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(dialog.querySelectorAll('.je-entry-card').length).toBe(2);
      for (const width of [296, 336, 366]) {
        dialog.style.width = width + 'px';
        expect(dialog.offsetWidth).toBeLessThanOrEqual(width);
        expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth + 1);
        const grid = dialog.querySelector<HTMLElement>('.je-card-grid')!;
        expect(getComputedStyle(grid).gridTemplateColumns.split(' ').length).toBe(1);
        expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
        body.scrollTop = body.scrollHeight;
        const footer = dialog.querySelector('.je-footer')!.getBoundingClientRect();
        expect(footer.bottom).toBeLessThanOrEqual(body.getBoundingClientRect().bottom + 1);
      }
    } finally {
      if (!hydrated) html.classList.remove('hydrated');
    }
  });
});
