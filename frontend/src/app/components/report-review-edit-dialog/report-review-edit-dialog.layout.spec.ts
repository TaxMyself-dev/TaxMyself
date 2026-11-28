import { Component, Input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { DocumentFilePreviewComponent } from '../document-file-preview/document-file-preview.component';
import { ReportReviewEditDialogComponent } from './report-review-edit-dialog.component';

@Component({selector: 'app-document-file-preview', standalone: true, template: ''})
class PreviewStub {
  @Input() documentId: number | null = null;
  @Input() businessNumber = '';
}

describe('review edit dialog field alignment', () => {
  let wasHydrated: boolean;
  beforeEach(async () => {
    // Ionic's global stylesheet hides body until app bootstrap marks hydration.
    // TestBed does not bootstrap Ionic, so establish the same visible state.
    wasHydrated = document.documentElement.classList.contains('hydrated');
    document.documentElement.classList.add('hydrated');
    await TestBed.configureTestingModule({
      imports: [ReportReviewEditDialogComponent, NoopAnimationsModule],
      providers: [provideRouter([])],
    }).overrideComponent(ReportReviewEditDialogComponent, {
      remove: {imports: [DocumentFilePreviewComponent]}, add: {imports: [PreviewStub]},
    }).compileComponents();
  });
  afterEach(() => {
    if (!wasHydrated) document.documentElement.classList.remove('hydrated');
  });

  for (const showVat of [true, false]) {
    it(`keeps desktop pairs horizontally aligned (VAT fields: ${showVat})`, async () => {
      const fixture = TestBed.createComponent(ReportReviewEditDialogComponent);
      const component = fixture.componentInstance;
      component.visible = true;
      component.hasDocument = true;
      component.showVatFields = showVat;
      component.fields = {
        supplier: 'ספק דמו', supplierId: '', date: '2026-05-31', amount: 846.73,
        currency: 'USD', ilsAmount: 3000, fxRateToIls: 3.5,
        documentVatAmount: 46.73, vatTaxableBase: 300, vatExemptAmount: 500,
        category: '', subCategory: '', subCategoryId: null, accountId: null,
        vatPercent: 0, taxPercent: 0, reductionPercent: 0, isEquipment: false,
        reportPeriod: '5-6/2026', reportPeriodOverridden: false,
      };
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const field = (label: string) => {
        const title = Array.from(root.querySelectorAll('.field-label')).find(el => el.textContent?.trim() === label);
        expect(title).withContext(label).toBeDefined();
        return title!.parentElement!.getBoundingClientRect();
      };
      const pair = (right: string, left: string) => {
        const a = field(right), b = field(left);
        expect(a.width).toBeGreaterThan(0);
        expect(Math.abs(a.top - b.top)).withContext(`${right} / ${left}`).toBeLessThan(2);
        expect(a.left).withContext('RTL order').toBeGreaterThan(b.left);
      };
      pair('תאריך', 'סכום במטבע המקור');
      pair('קטגוריה', 'תת קטגוריה');
      if (showVat) {
        const breakdown = Array.from(root.querySelectorAll('.field--vat-breakdown input'))
          .map(input => input.getBoundingClientRect());
        expect(breakdown.length).toBe(3);
        expect(Math.max(...breakdown.map(rect => rect.top)) - Math.min(...breakdown.map(rect => rect.top)))
          .withContext('All three VAT breakdown inputs share one row').toBeLessThan(2);
        pair('סכום חייב לפני מע״מ', 'סכום פטור ממע״מ');
        expect(root.querySelector<HTMLInputElement>('[aria-label="סכום המע״מ במסמך"]')?.value).toBe('46.73');
        const changes = spyOn(component.fieldsChange, 'emit');
        const vatInput = root.querySelector<HTMLInputElement>('[aria-label="סכום המע״מ במסמך"]')!;
        vatInput.value = '40';
        vatInput.dispatchEvent(new Event('input'));
        expect(changes).toHaveBeenCalledWith({ documentVatAmount: 40 });
        pair('% מע״מ', '% מס');
        pair('סוג מסמך', 'מס׳ הקצאה');
      } else {
        expect(root.querySelector('[aria-label="סכום המע״מ במסמך"]')).toBeNull();
      }
      expect(field('קטגוריה').top).toBeGreaterThan(field('סכום במטבע המקור').top);
      expect(field('% מס').top).toBeGreaterThan(field('קטגוריה').top);
      const amount = root.querySelector<HTMLInputElement>('[aria-label="סכום"]')!;
      const currency = root.querySelector<HTMLSelectElement>('[aria-label="מטבע"]')!;
      expect(Math.abs(amount.getBoundingClientRect().top - currency.getBoundingClientRect().top)).toBeLessThan(2);
      expect(Array.from(currency.options).map(o => o.textContent?.trim())).toEqual(['₪', '$', '€']);
      fixture.destroy();
    });
  }
});
