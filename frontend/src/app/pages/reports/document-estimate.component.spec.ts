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
    mode: 'estimate', vatRate: 0.18, from: '2026-01-01', to: '2026-01-31', pnl: false,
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

    f.detectChanges();
    return f;
  }
  function enter(f: ReturnType<typeof render>, value: string) {
    const input: HTMLInputElement = f.nativeElement.querySelector('input');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
  }
  for (const width of [320, 360, 1200]) {
    for (const pnl of [true, false]) {
      it('edits and clears one external amount at ' + width + (pnl ? ' P&L' : ' VAT'), () => {
        const f = render(pnl, width);
        const el: HTMLElement = f.nativeElement;
        const p = f.componentInstance;
        expect(el.querySelector('section').dir).toBe('rtl');
        expect(el.textContent).toContain('אומדן בלבד');
        expect(el.querySelectorAll('input').length).toBe(1);
        expect(el.querySelector('label').textContent).toContain(pnl ? 'מחזור לפני מע״מ' : 'מחזור חייב לפני מע״מ');
        expect(el.textContent).toContain('הכנסות מהמערכת');
        expect(el.textContent).toContain('סה״כ הכנסות');
        enter(f, '100');
        expect(p.summary().total).toBe(200);
        expect(pnl ? p.summary().profit : p.summary().vat).toBe(pnl ? 168 : 9);
        expect(el.querySelector('.result').textContent).toContain(pnl ? 'רווח עסקי משוער' : 'סה״כ משוער לתשלום');
        expect(el.scrollWidth).toBeLessThanOrEqual(width + 1);
        const pdf = Array.from(el.querySelectorAll('button')).find(b => b.textContent.includes('שמור כ־PDF'));
        expect(pdf.classList).toContain('black');
        expect(getComputedStyle(pdf).backgroundColor).toBe('rgb(0, 0, 0)');
        expect(getComputedStyle(pdf).color).toBe('rgb(255, 255, 255)');
        expect(pdf.scrollWidth).toBeLessThanOrEqual(pdf.clientWidth + 1);
        spyOn(window, 'print');
        pdf.click();
        expect(window.print).toHaveBeenCalledTimes(1);
        if (pnl) {
          p.flat.set(true);
          expect(p.summary().profit).toBe(140);
          p.flat.set(false);
        }
        enter(f, '50.25');
        expect(p.summary().total).toBe(150.25);
        if (!pnl) expect(p.summary().output).toBe(27.05);
        enter(f, '0');
        expect(p.summary().total).toBe(100);
        enter(f, '-1');
        expect(pdf.disabled).toBeTrue();
        enter(f, '1.123');
        expect(pdf.disabled).toBeTrue();
        enter(f, '');
        expect(pdf.disabled).toBeFalse();
        expect(p.summary().total).toBe(100);
        expect(pnl ? p.summary().profit : p.summary().vat).toBe(pnl ? 68 : -9);
      });
    }
  }
  it('omits both income rows without documents, even after adding turnover', () => {
    const f = render(false, 320);
    for (const pnl of [false, true]) {
      f.componentRef.setInput('data', { ...report, pnl, lines: [],
        totals: { ...report.totals, income: 0, output: 0, current: 1445.08, equipment: 0 } });
      f.detectChanges();
      expect(f.nativeElement.querySelector('input').value).toBe('');
      enter(f, '5000');
      expect(f.nativeElement.textContent).not.toContain('הכנסות מהמערכת');
      expect(f.nativeElement.textContent).not.toContain('סה״כ הכנסות');
      expect(f.componentInstance.summary().total).toBe(5000);
      if (!pnl) expect(f.nativeElement.querySelector('.result').textContent).toContain('545.08');
    }
  });
  it('keeps zero-VAT income and actual mixed VAT, using only the supplied rate for the addition', () => {
    const f = render(false, 360);
    for (const output of [0, 1080]) {
      f.componentRef.setInput('data', { ...report, vatRate: 0.17, totals: { ...report.totals, income: 7000, output } });
      f.detectChanges();
      enter(f, '5000');
      expect(f.nativeElement.textContent).toContain('הכנסות מהמערכת');
      expect(f.componentInstance.summary().output).toBe(output + 850);
      expect(f.componentInstance.summary().total).toBe(12000);
    }
  });
  it('resets on a new business or period and blocks an ambiguous addition only', () => {
    const f = render(false, 320);
    enter(f, '100');
    f.componentRef.setInput('business', 'other');
    f.detectChanges();
    expect(f.componentInstance.summary().external).toBe(0);
    enter(f, '500');
    f.componentRef.setInput('data', { ...report, from: '2024-12-01', vatRate: null });
    f.detectChanges();
    expect(f.componentInstance.summary().external).toBe(0);
    expect(f.nativeElement.querySelector('.result')).toBeTruthy();
    enter(f, '500');
    expect(f.nativeElement.querySelector('[role=alert]')).toBeTruthy();
    expect(f.nativeElement.querySelector('.result')).toBeNull();
    expect(f.nativeElement.querySelector('button').disabled).toBeTrue();
  });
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
