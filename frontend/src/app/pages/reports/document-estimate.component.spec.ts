import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { DocumentEstimateComponent, EstimateRequest } from './document-estimate.component';
import { PnLReportJournalPageModule } from '../pnl-report-journal/pnl-report-journal.module';
import { VatReportJournalPageModule } from '../vat-report-journal/vat-report-journal.module';

describe('Document-based estimates in existing reports', () => {
  const report = {
    mode: 'estimate', from: '2026-01-01', to: '2026-01-31', pnl: false,
    totals: { income: 100, output: 18, current: 9, equipment: 18, expenses: 25, depreciation: 7, vat: -9, profit: 68 },
    lines: [{ kind: 'income', name: 'Example', date: '2026-01-01', number: '104', amount: 100, vat: 18 }],
  };
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DocumentEstimateComponent, PnLReportJournalPageModule, VatReportJournalPageModule],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations()],
    }).compileComponents();
  });
  function render(pnl: boolean, width: number) {
    const f = TestBed.createComponent(DocumentEstimateComponent);
    f.componentRef.setInput('data', { ...report, pnl });
    f.componentRef.setInput('business', '123456789');
    f.nativeElement.style.width = width + 'px';
    f.componentInstance.editing.set(true);
    f.detectChanges();
    return f;
  }
  for (const width of [360, 1200]) {
    it('shows a marked VAT estimate with temporary income at ' + width, () => {
      const f = render(false, width);
      const p = f.componentInstance;
      expect(f.nativeElement.textContent).toContain('הדוח שלך לפני בדיקת רואה החשבון');
      expect(f.nativeElement.textContent).toContain('מע״מ משוער להחזר');
      p.form.patchValue({ net: 100, zero: 15, exempt: 5, vat: 18 });
      f.detectChanges();
      expect(p.summary().total).toBe(220);
      expect(p.summary().vat).toBe(9);
      expect(f.nativeElement.textContent).toContain('מע״מ משוער לתשלום');
      expect(f.nativeElement.scrollWidth).toBeLessThanOrEqual(width + 1);
      spyOn(window, 'print');
      p.print();
      expect(window.print).toHaveBeenCalled();
      p.clear();
      expect(p.summary().total).toBe(100);
      expect(p.summary().vat).toBe(-9);
    });
    it('keeps P&L expenses separate from depreciation at ' + width, () => {
      const f = render(true, width);
      const p = f.componentInstance;
      expect(f.nativeElement.textContent).toContain('רווח עסקי משוער');
      expect(f.nativeElement.querySelectorAll('app-input-text').length).toBe(1);
      p.form.patchValue({ net: 100 });
      expect(p.summary().profit).toBe(168);
      p.flat.set(true);
      expect(p.summary().profit).toBe(140);
      expect(f.nativeElement.scrollWidth).toBeLessThanOrEqual(width + 1);
    });
  }
  it('cancels the prior business and never falls back to an official report on failure', () => {
    const http = TestBed.inject(HttpTestingController);
    const state = TestBed.runInInjectionContext(() => new EstimateRequest());
    const official = jasmine.createSpy();
    const done = jasmine.createSpy();
    const load = (bn: string) => state.load('vat', bn, '01/01/2026', '31/01/2026', official, done);
    load('first');
    const first = http.expectOne(r => r.params.get('businessNumber') === 'first');
    load('second');
    expect(first.cancelled).toBeTrue();
    http.expectOne(r => r.params.get('from') === '2026-01-01').flush({}, {status:403, statusText:'Forbidden'});
    expect(official).not.toHaveBeenCalled();
    expect(state.failed()).toBeTrue();
    load('third');
    http.expectOne(r => r.params.get('businessNumber') === 'third').flush(report);
    expect(state.data()?.totals.income).toBe(100);
    load('third');
    http.expectOne(r => r.params.get('businessNumber') === 'third').flush({mode:'official'});
    expect(official).toHaveBeenCalledTimes(1);
    expect(state.data()).toBeNull();
    http.verify();
  });
});
