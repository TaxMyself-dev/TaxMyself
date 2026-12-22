import { CommonModule } from '@angular/common';
import { Component, computed, input, output, signal, OnInit } from '@angular/core';
import { FormsModule, FormControl, FormGroup, Validators } from '@angular/forms';
import { SegmentedControlComponent } from '../../components/segmented-control/segmented-control.component';
import { InputSelectComponent } from '../../components/input-select/input-select.component';
import { InputTextComponent } from '../../components/input-text/input-text.component';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import type { Payment } from './home-beta.component';

export interface ClassificationOption {
  id: number;
  category: string;
  name: string;
  private: boolean;
  tax: number | null;
  vat: number | null;
}
export interface ClassificationChange {
  subId: number;
  applyToMerchant: boolean;
  tax: number | null;
  vat: number | null;
}
function percent() {
  return new FormControl<number | null>(null, [
    Validators.required,
    Validators.min(0),
    Validators.max(100),
    Validators.pattern(/^\d+(\.\d{1,2})?$/),
  ]);
}

@Component({
  standalone: true,
  selector: 'app-home-classification',
  imports: [
    CommonModule,
    FormsModule,
    SegmentedControlComponent,
    InputSelectComponent,
    InputTextComponent,
    ButtonComponent,
  ],
  templateUrl: './home-classification.component.html',
  styles: [
    `
      :host {
        display: grid;
        gap: 16px;
        margin-top: 18px;
        min-width: 0;
        color: var(--text-color, #192654);
      }
      .fields,
      .rates,
      .actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 12px;
      }
      .fields > * {
        flex: 1 1 180px;
        min-width: 0;
      }
      .rates {
        border-radius: 12px;
        padding: 14px;
        background: #e6f7f1;
        color: #126653;
      }
      .rates span {
        display: grid;
        gap: 3px;
        font-size: 14px;
      }
      .rates bdi {
        font-size: 22px;
        font-weight: 700;
        justify-self: start;
      }
      .rates app-p-button,
      .actions {
        margin-inline-start: auto;
      }
      .scope {
        display: grid;
        gap: 8px;
        border-top: 1px solid #dde1e9;
        padding-top: 14px;
      }
      small {
        font-size: 14px;
        line-height: 1.45;
      }
    `,
  ],
})
export class HomeClassificationComponent implements OnInit {
  readonly row = input.required<Payment>();
  readonly options = input.required<ClassificationOption[]>();
  readonly showVat = input.required<boolean>();
  readonly exception = input<{ tax: number; vat: number | null } | null>(null);
  readonly busy = input(false);
  readonly save = output<ClassificationChange>();
  readonly cancel = output<void>();
  readonly color = ButtonColor;
  readonly size = ButtonSize;
  readonly types = [
    { value: 'business', label: 'הוצאה עסקית' },
    { value: 'private', label: 'הוצאה פרטית' },
  ];
  readonly scopes = [
    { value: 'once', label: 'רק תנועה זו' },
    { value: 'merchant', label: 'כל התנועות התואמות' },
  ];
  readonly type = signal('business');
  readonly scope = signal('once');
  readonly custom = signal(false);
  readonly category = signal('');
  readonly choice = signal<ClassificationOption | null>(null);
  readonly form = new FormGroup({
    parent: new FormControl(''),
    sub: new FormControl<number | null>(null),
    vat: percent(),
    tax: percent(),
  });
  readonly available = computed(() =>
    this.options().filter((o) => o.private === (this.type() === 'private'))
  );
  readonly groups = computed(() =>
    [...new Set(this.available().map((o) => o.category))].map((name) => ({ name, value: name }))
  );
  readonly children = computed(() =>
    this.available()
      .filter((o) => o.category === this.category())
      .map((o) => ({ name: o.name, value: o.id }))
  );

  ngOnInit() {
    const row = this.row();
    this.type.set(row.kind === 'private' ? 'private' : 'business');
    const pick =
      this.available().find((o) => o.id === row.subId) ??
      this.available().find((o) => o.name === row.subCategory && o.category === row.category);
    if (pick) {
      this.category.set(pick.category);
      this.form.patchValue({ parent: pick.category, sub: pick.id });
      this.selectSub();
      const rates = this.exception();
      if (rates && !pick.private) {
        this.custom.set(true);
        this.form.patchValue({ tax: rates.tax, vat: this.showVat() ? rates.vat : 0 });
      }
    }
  }
  selectType(type: string) {
    if (type === this.type()) return;
    this.type.set(type);
    this.form.controls.parent.reset('');
    this.selectCategory();
  }
  selectCategory() {
    this.category.set(this.form.controls.parent.value);
    this.form.controls.sub.reset();
    this.selectSub();
  }
  selectSub() {
    const pick = this.available().find(
      (o) => o.id === this.form.controls.sub.value && o.category === this.category()
    );
    this.choice.set(pick ?? null);
    this.custom.set(false);
    this.form.patchValue({ tax: pick?.tax ?? null, vat: this.showVat() ? pick?.vat ?? null : 0 });
  }
  submit() {
    const choice = this.choice();
    if (this.busy() || !choice || (this.custom() && this.form.invalid)) return;
    const { vat, tax } = this.form.getRawValue();
    this.save.emit({
      subId: choice.id,
      applyToMerchant: this.scope() === 'merchant',
      vat: this.custom() && this.showVat() ? Number(vat) : null,
      tax: this.custom() ? Number(tax) : null,
    });
  }
}
