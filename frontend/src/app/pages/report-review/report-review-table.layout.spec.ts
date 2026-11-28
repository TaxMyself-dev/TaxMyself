import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ReportReviewPageModule } from './report-review.module';
import { ReportReviewPage } from './report-review.page';
import { GenericService } from 'src/app/services/generic.service';
import { AuthService } from 'src/app/services/auth.service';
import { ExpenseDataService } from 'src/app/services/expense-data.service';
import { ReportReviewService } from 'src/app/services/report-review.service';
import { BusinessType } from 'src/app/shared/enums';

describe('expense review rendered table', () => {
  let hydrated: boolean;
  beforeEach(async () => {
    hydrated = document.documentElement.classList.contains('hydrated');
    document.documentElement.classList.add('hydrated');
    await TestBed.configureTestingModule({
      imports: [ReportReviewPageModule, NoopAnimationsModule],
      providers: [provideHttpClient(), provideRouter([]), MessageService,
        { provide: AuthService, useValue: { getRealUserDataFromLocalStorage: () => null, isViewingDemoUser: () => true } },
        { provide: GenericService, useValue: { isMobile: signal(false), businesses: signal([{ businessNumber: 'demo', businessType: BusinessType.EXEMPT }]) } },
        { provide: ExpenseDataService, useValue: {} },
        { provide: ReportReviewService, useValue: {} },
      ],
    }).compileComponents();
    spyOn(ReportReviewPage.prototype, 'ngOnInit').and.stub();
  });
  afterEach(() => { if (!hydrated) document.documentElement.classList.remove('hydrated'); });

  it('stacks the exempt percentage below its amount and keeps status nearby on a wide table', async () => {
    const fixture = TestBed.createComponent(ReportReviewPage);
    const page = fixture.componentInstance;
    page.businessNumber.set('demo');
    page.mode.set('with_banking');
    page.rows.set([{
      rowKey: 'doc:1', type: 'doc_only', documentId: 1, supplier: 'ספק דמו',
      amount: 354, sourceAmountMissing: false, taxPercent: 100, vatPercent: 0,
      category: 'עסק', subCategory: 'הוצאות משרד', mappingStatus: 'READY',
      extractionStatus: 'complete', date: '2026-01-19', documentType: 'tax_invoice_receipt',
      currency: 'ILS', selected: false,
    } as any]);
    const root = fixture.nativeElement as HTMLElement;
    root.style.cssText = 'display:block;width:1840px;direction:rtl';
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const recognition = root.querySelector('.review-tax-recognition')!;
    const values = recognition.querySelectorAll('bdi');
    const amount = values[0].getBoundingClientRect();
    const percent = values[1].getBoundingClientRect();
    const status = root.querySelector('.review-document-status')!.getBoundingClientRect();
    expect(percent.top).toBeGreaterThanOrEqual(amount.bottom);
    expect(parseFloat(getComputedStyle(values[1]).fontSize)).toBeLessThan(parseFloat(getComputedStyle(values[0]).fontSize));
    expect(Math.abs((amount.left + amount.right) / 2 - (status.left + status.right) / 2)).toBeLessThan(210);
    expect(root.textContent).toContain('מוכר למס');
  });
});
