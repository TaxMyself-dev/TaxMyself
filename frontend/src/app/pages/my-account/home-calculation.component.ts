import { CommonModule } from '@angular/common';
import { Component, computed, input, output, signal } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { DialogModule } from 'primeng/dialog';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { InputTextComponent } from '../../components/input-text/input-text.component';
import type { Payment } from './home-beta.component';

type Amounts = { vat: number | null; tax: number | null };
type Target = { target: string; gross: number | null; amounts: Amounts; editable: boolean };
type Line = Target & {
  id: string;
  source: 'document' | 'estimate' | 'unavailable';
  rates: Amounts | null;
  custom: boolean;
};
type Category = Target & { name: string; lines: Line[]; rule: Amounts | null };
export interface Calculation {
  categories: Category[];
  showVat: boolean;
  amounts: Amounts;
  documented: Amounts;
  estimated: Amounts;
  estimateCount: number;
  excluded: number;
}
export interface RuleChange {
  rule: { target: string; reset: boolean; vat: number | null; tax: number | null };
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
  imports: [CommonModule, DialogModule, ButtonComponent, InputTextComponent],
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
  readonly saveRule = output<RuleChange>();
  readonly color = ButtonColor;
  readonly size = ButtonSize;
  readonly opened = signal(false);
  readonly expanded = signal('');
  readonly editing = signal<{ target: string; name: string; single: boolean; custom: boolean } | null>(null);
  readonly form = new FormGroup({ vat: percentage(), tax: percentage() });
  readonly payments = computed(() => new Map(this.rows().map(p => [p.id, p])));
  readonly metrics = computed(() => {
    const c = this.calculation();
    return (['vat', 'tax'] as const).filter(k => k === 'tax' || c.showVat).map(k => ({
      key: k,
      title: k === 'vat' ? 'פוטנציאל קיזוז מע״מ' : 'פוטנציאל הוצאות מוכרות',
      value: c.amounts[k],
      documented: c.documented[k],
      estimated: c.estimated[k],
      share: c.amounts[k] > 0 ? Math.min(100, Math.max(0, 100 * (c.documented[k] ?? 0) / c.amounts[k])) : 0,
    }));
  });

  commonRate(lines: Line[], field: keyof Amounts) {
    const rates = new Set(lines.filter(l => l.amounts[field] != null).map(l => l.rates?.[field]));
    return rates.size === 1 ? [...rates][0] ?? null : null;
  }

  close() {
    this.opened.set(false);
    this.expanded.set('');
    this.editing.set(null);
  }

  toggle(category: Category) {
    this.editing.set(null);
    this.expanded.update(id => id === category.target ? '' : category.target);
  }

  edit(category: Category, line?: Line) {
    const group = category.lines.filter(l => l.editable && !l.custom);
    const rates = line ? line.rates : category.rule ?? {
      vat: this.commonRate(group, 'vat'), tax: this.commonRate(group, 'tax'),
    };
    this.form.reset({ vat: this.calculation().showVat ? rates?.vat : 0, tax: rates?.tax });
    this.editing.set({
      target: line?.target ?? category.target, single: !!line,
      name: line ? this.payments().get(line.id)?.name : category.name,
      custom: line ? line.custom : !!category.rule,
    });
  }

  save(reset = false) {
    const edit = this.editing();
    if (!edit || this.busy() || (!reset && this.form.invalid)) return;
    const { vat, tax } = this.form.getRawValue();
    this.saveRule.emit({
      rule: { target: edit.target, vat: this.calculation().showVat && !reset ? Number(vat) : null, tax: reset ? null : Number(tax), reset },
      done: () => this.editing.set(null),
    });
  }
}
