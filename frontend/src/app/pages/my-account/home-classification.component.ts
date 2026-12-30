import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { environment } from 'src/environments/environment';
import { Component, computed, input, output, signal, OnInit, OnDestroy, inject } from '@angular/core';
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
  scope?: 'annual' | 'technical';
  tax: number | null;
  vat: number | null;
}
export interface ClassificationChange {
  subId: number;
  targetBusiness?: string;
  applyToMerchant: boolean;
  privateOverride: boolean;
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
        color: var(--text-color, var(--night-ink, #192654));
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
        background: var(--night-mint, #e6f7f1);
        color: var(--night-good, #126653);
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
        border-top: 1px solid var(--night-line, #dde1e9);
        padding-top: 14px;
      }
      small {
        font-size: 14px;
        line-height: 1.45;
      }
    `,
  ],
})
export class HomeClassificationComponent implements OnInit, OnDestroy {
  private http = inject(HttpClient);
  private catalogRequest?: Subscription;
  readonly source = input.required<string>();
  readonly businesses = input.required<{ businessNumber: string; businessName?: string }[]>();
  readonly businessItems = computed(() => this.businesses().map(b => ({
    name: b.businessName || b.businessNumber, value: b.businessNumber
  })));
  readonly moving = signal(false);
  readonly moveChange = output<boolean>();
  readonly catalogLoading = signal(false);
  readonly catalogError = signal(false);
  private destination = signal<{options: ClassificationOption[]; showVat: boolean} | null>(null);
  readonly showVat = computed(() => this.moving() ? !!this.destination()?.showVat : this.sourceVat());
  readonly row = input.required<Payment>();
  readonly options = input.required<ClassificationOption[]>();
  readonly sourceVat = input.required<boolean>();
  readonly income = computed(() => this.row().kind === 'income');
  readonly exception = input<{ tax: number; vat: number | null } | null>(null);
  readonly busy = input(false);
  readonly save = output<ClassificationChange>();
  readonly cancel = output<void>();
  readonly privateChange = output<boolean>();
  readonly color = ButtonColor;
  readonly size = ButtonSize;
  readonly types = [
    { value: 'business', label: 'הוצאה עסקית' },
    { value: 'private', label: 'הוצאה פרטית' },
    { value: 'annual', label: 'דוח שנתי' },
    { value: 'technical', label: 'תנועה טכנית' },
  ];
  readonly scopes = [
    { value: 'once', label: 'רק התנועה הזו' },
    { value: 'merchant', label: 'כל התנועות מאותו ספק' },
  ];
  readonly type = signal('business');
  readonly scope = signal('once');
  readonly custom = signal(false);
  readonly category = signal('');
  readonly choice = signal<ClassificationOption | null>(null);
  readonly form = new FormGroup({
    business: new FormControl(''),
    parent: new FormControl(''),
    sub: new FormControl<number | null>(null),
    vat: percent(),
    tax: percent(),
  });
  readonly available = computed(() =>
    (this.moving() ? this.destination()?.options ?? [] : this.options())
      .filter((o) => this.income() || (o.scope ? o.scope === this.type()
        : this.type() === 'private' || (this.type() === 'business' && !o.private)))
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
    this.form.controls.business.setValue(this.source());
    const row = this.row();
    this.type.set(this.income() ? 'business' : row.annual ? 'annual' : row.technical ? 'technical'
      : row.kind === 'private' ? 'private' : 'business');
    const pick =
      this.available().find((o) => o.id === row.subId) ??
      this.available().find((o) => o.name === row.subCategory && o.category === row.category);
    this.setChoice(pick ?? this.privateDefault());
    if (pick) {
      const rates = this.exception();
      if (rates && this.type() === 'business') {
        this.custom.set(true);
        this.form.patchValue({ tax: rates.tax, vat: this.showVat() ? rates.vat : 0 });
      }
    }
  }
  ngOnDestroy() {
    this.catalogRequest?.unsubscribe();
  }
  selectBusiness() {
    const business = this.form.controls.business.value;
    const previous = this.choice();
    this.catalogRequest?.unsubscribe();
    this.catalogError.set(false);
    this.destination.set(null);
    this.moving.set(business !== this.source());
    this.moveChange.emit(this.moving());
    this.setChoice();
    const restore = () => {
      this.catalogLoading.set(false);
      const row = this.row();
      this.setChoice(this.available().find(o => o.category === (previous?.category ?? row.category)
        && o.name === (previous?.name ?? row.subCategory)));
    };
    if (!this.moving()) return restore();
    this.catalogLoading.set(true);
    this.catalogRequest = this.http.get<{options: ClassificationOption[]; showVat: boolean}>(
      environment.apiUrl + 'home-beta/classification-options', {params: {business, ...(this.income() ? { kind: 'income' } : {})}}
    ).subscribe({
      next: result => { this.destination.set(result); restore(); },
      error: () => { this.catalogError.set(true); this.catalogLoading.set(false); }
    });
  }
  private privateDefault() {
    if (this.type() !== 'private') return undefined;
    const privateOptions = this.available().filter(o => o.private);
    return privateOptions.find(o => ['כללי', 'אחר', 'הוצאה פרטית', 'הוצאות פרטיות'].includes(o.name.trim()));
  }
  private setChoice(pick?: ClassificationOption) {
    this.category.set(pick?.category ?? '');
    this.form.patchValue({ parent: this.category(), sub: pick?.id ?? null });
    this.selectSub();
  }
  selectType(type: string) {
    if (type === this.type()) return;
    this.type.set(type);
    this.privateChange.emit(type !== 'business');
    if (type !== 'business' && this.moving()) {
      this.form.controls.business.setValue(this.source());
      this.selectBusiness();
    }
    // The treatment and the category are separate. Preserve the selection
    // and any in-progress business rates when toggling back and forth.
    const pick = this.choice();
    if (pick && this.available().some(o => o.id === pick.id)) return;
    if (pick || !this.groups().some(g => g.value === this.category())) this.setChoice(this.privateDefault());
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
    const custom = this.type() === 'business' && this.custom();
    if (this.busy() || !choice || (custom && this.form.invalid)) return;
    const { vat, tax } = this.form.getRawValue();
    this.save.emit({
      subId: choice.id,
      ...(this.moving() ? { targetBusiness: this.form.controls.business.value } : {}),
      applyToMerchant: this.scope() === 'merchant',
      privateOverride: this.type() === 'private' && !choice.private,
      vat: custom && this.showVat() ? Number(vat) : null,
      tax: custom ? Number(tax) : null,
    });
  }
}
