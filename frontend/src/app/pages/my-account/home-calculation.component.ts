import { CommonModule } from '@angular/common';
import { Component, computed, input, output, signal } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { DialogModule } from 'primeng/dialog';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { InputSelectComponent } from '../../components/input-select/input-select.component';
import { InputTextComponent } from '../../components/input-text/input-text.component';
import type { Payment } from './home-beta.component';

type Amounts = { vat: number | null; tax: number | null };
type Target = { target: string; gross: number | null; amounts: Amounts; editable: boolean };
type Line = Target & {
  id: string;
  documentName?: string;
  date?: string;
  source: 'document' | 'estimate' | 'unavailable';
  rates: Amounts | null;
  custom: boolean;
};
type Choice = Amounts & { id: number; label: string };
type Standalone = { target: string; name: string; subId: number | null; custom: boolean; label: string; date: string; rates: Amounts };
type Category = Target & { subId: number; parent: string; name: string; lines: Line[]; rule: Amounts | null };
export interface Calculation {
  documentOnly?: boolean;
  gross?: number | null;
  categories: Category[];
  choices: Choice[];
  standalone: Standalone[];
  showVat: boolean;
  amounts: Amounts;
  documented: Amounts;
  estimated: Amounts;
  estimateCount: number;
  estimateIds?: string[];
  excluded: number;
}
export interface RuleChange {
  rule: { target: string; subId: number; reset: boolean; vat: number | null; tax: number | null };
  done: () => void;
}

function percentage() {
  return new FormControl<number | null>(null, [
    Validators.required, Validators.min(0), Validators.max(100), Validators.pattern(/^\d+(\.\d{1,2})?$/),
  ]);
}

@Component({
  selector: 'app-home-calculation',
  standalone: true,
  imports: [CommonModule, DialogModule, ButtonComponent, InputTextComponent, InputSelectComponent],
  templateUrl: './home-calculation.component.html',
  styleUrls: ['./home-calculation.component.scss'],
})
export class HomeCalculationComponent {
  readonly calculation = input.required<Calculation>();
  readonly rows = input.required<Payment[]>();
  readonly gross = input.required<number | null>();
  readonly subtitle = input.required<string>();
  readonly busy = input(false);
  readonly error = input('');
  readonly showEstimated = output<void>();
  readonly editPayment = output<Payment>();
  readonly saveRule = output<RuleChange>();
  readonly color = ButtonColor;
  readonly size = ButtonSize;
  readonly opened = signal(false);
  readonly expanded = signal('');
  readonly editing = signal<{ target: string; name: string; single: boolean; document: boolean; custom: boolean } | null>(null);
  readonly status = signal('');
  readonly options = computed(() => this.calculation().choices.map(c => ({ name: c.label, value: c.id })));
  readonly form = new FormGroup({ subId: new FormControl<number | null>(null, Validators.required), vat: percentage(), tax: percentage() });
  readonly payments = computed(() => new Map(this.rows().map(p => [p.id, p])));
  readonly metrics = computed(() => {
    const c = this.calculation();
    return (['vat', 'tax'] as const).filter(k => k === 'tax' || c.showVat).map(k => ({
      key: k,
      title: k === 'vat' ? 'פוטנציאל קיזוז מע״מ' : 'פוטנציאל הוצאות מוכרות',
      titleCard: k === 'vat' ? 'קיזוז מע״מ' : 'הוצאה מוכרת למס הכנסה',
      value: c.documentOnly ? this.documentTotal(c.categories, k) : c.amounts[k],
    }));
  });

  // Include pending document lines, but not estimates for payments with no document.
  private documentTotal(categories: Category[], field: keyof Amounts) {
    const known = categories.map(category => category.amounts[field]).filter(value => value != null);
    return known.length ? known.reduce((sum, value) => sum + Math.round(value * 100), 0) / 100 : null;
  }

  commonRate(lines: Line[], field: keyof Amounts) {
    const rates = new Set(lines.filter(l => l.amounts[field] != null).map(l => l.rates?.[field]));
    return rates.size === 1 ? [...rates][0] ?? null : null;
  }

  close() {
    this.status.set('');
    this.opened.set(false);
    this.expanded.set('');
    this.editing.set(null);
  }

  toggle(category: Category) {
    this.editing.set(null);
    this.expanded.update(id => id === category.target ? '' : category.target);
  }

  editLine(category: Category, line: Line) {
    const doc=this.calculation().standalone.find(d=>d.target===line.target);
    if (doc) return this.editDocument(doc);
    const row=this.payments().get(line.id);
    if(row && this.calculation().documentOnly) {
      this.editing.set(null);
      this.editPayment.emit(row);
    } else this.edit(category,line);
  }

  edit(category: Category, line?: Line) {
    this.status.set('');
    this.setValues(category.subId, line ? line.rates : category.rule);
    this.editing.set({
      target: line?.target ?? category.target, single: !!line, document: false,
      name: line ? this.payments().get(line.id)?.name : category.name,
      custom: !!line?.custom,
    });
  }

  editDocument(doc: Standalone) {
    this.status.set('');
    this.setValues(doc.subId, doc.rates);
    this.editing.set({ target: doc.target, name: doc.name, single: true, document: true, custom: doc.custom });
  }

  setValues(subId: number | null, rates: Amounts | null) {
    this.form.reset({ subId, vat: this.calculation().showVat ? rates?.vat ?? null : 0, tax: rates?.tax ?? null });
  }

  chooseSub() {
    const sub = this.calculation().choices.find(c => c.id === this.form.controls.subId.value);
    if (sub) this.setValues(sub.id, sub);
  }

  save(reset = false) {
    const edit = this.editing();
    if (!edit || this.busy() || (!reset && this.form.invalid)) return;
    const { subId, vat, tax } = this.form.getRawValue();
    const choice = this.calculation().choices.find(c => c.id === subId);
    if (!choice) return;
    // Merely choosing a subcategory must not freeze its current percentages.
    const inherit = edit.single && (reset || (!edit.custom || this.form.controls.tax.pristine && this.form.controls.vat.pristine)
      && choice.tax === Number(tax) && (!this.calculation().showVat || choice.vat === Number(vat)));
    this.saveRule.emit({
      rule: { target: edit.target, subId, vat: this.calculation().showVat && !inherit ? Number(vat) : null,
        tax: inherit ? null : Number(tax), reset: inherit },
      done: () => {
        this.editing.set(null);
        this.status.set(edit.single ? 'השינוי נשמר לפריט שנבחר.' : 'הכלל נשמר לעסק לכל התקופות.');
      },
    });
  }
}
