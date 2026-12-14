import { Component, computed, input, output, inject, signal, Signal } from '@angular/core';
import { FormGroup, Validators, ReactiveFormsModule, FormControl } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { FilterField } from './filter-fields-model.component';
import { InputSelectComponent } from '../input-select/input-select.component';
import { PeriodSelectComponent } from '../period-select/period-select.component';
import { ButtonComponent } from '../button/button.component';
import { ISelectItem } from 'src/app/shared/interface';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { DialogModule } from 'primeng/dialog';
import { inputsSize, ReportingPeriodType } from 'src/app/shared/enums';
import { GenericService } from 'src/app/services/generic.service';

@Component({
  selector: 'app-filter-tab',
  standalone: true,
  templateUrl: './filter-tab.component.html',
  styleUrls: ['./filter-tab.component.scss'],
  imports: [
    CommonModule,
    ReactiveFormsModule,
    InputSelectComponent,
    PeriodSelectComponent,
    ButtonComponent,
    DialogModule,
  ]
})
export class FilterTabComponent {

  private genericService = inject(GenericService);

  buttonSize = ButtonSize;
  inputSize = inputsSize;
  buttonColor = ButtonColor;

  isMobile = computed(() => this.genericService.isMobile());
  
  // The filter field configuration
  config = input<FilterField[]>([]);
  mobileSheet = input(false);
  readonly useSheet = computed(() => this.mobileSheet() && this.isMobile());
  readonly draft = signal<FormGroup | null>(null);
  readonly activePreset = signal<string | null>('current');
  readonly periodField = computed(() => this.config().find(field => field.type === 'period'));
  readonly presets = [
    { key: 'current', label: 'החודש', mode: ReportingPeriodType.MONTHLY, offset: 0 },
    { key: 'previous', label: 'חודש קודם', mode: ReportingPeriodType.MONTHLY, offset: -1 },
    { key: 'year', label: 'השנה', mode: ReportingPeriodType.ANNUAL, offset: 0 },
  ];
  private readonly periodControls = ['periodMode', 'year', 'month', 'startDate', 'endDate'];

  openSheet(): void {
    const controls = Object.entries(this.parentForm().controls).map(([key, control]) =>
      [key, new FormControl({value: control.value, disabled: control.disabled}, control.validator)] as const);
    this.draft.set(new FormGroup(Object.fromEntries(controls)));
  }

  applyDraft(): void {
    const draft = this.draft();
    if (!draft?.valid) return;
    const form = this.parentForm();
    for (const key of this.periodControls) {
      if (!draft.get(key)) form.removeControl(key);
    }
    for (const [key, source] of Object.entries(draft.controls)) {
      if (form.get(key)) form.get(key)!.setValue(source.value);
      else form.addControl(key, new FormControl(source.value, source.validator));
    }
    this.activePreset.set(null);
    this.draft.set(null);
    this.onApply();
  }

  applyPreset(preset: typeof this.presets[number]): void {
    const form = this.parentForm();
    const today = new Date();
    const period = new Date(today.getFullYear(), today.getMonth() + preset.offset, 1);
    for (const key of ['startDate', 'endDate', ...(preset.mode === ReportingPeriodType.ANNUAL ? ['month'] : [])]) {
      form.removeControl(key);
    }
    const values = { periodMode: preset.mode, year: period.getFullYear(),
      ...(preset.mode === ReportingPeriodType.MONTHLY ? { month: String(period.getMonth() + 1) } : {}) };
    for (const [key, value] of Object.entries(values)) {
      if (form.get(key)) form.get(key)!.setValue(value);
      else form.addControl(key, new FormControl(value, Validators.required));
    }
    this.activePreset.set(preset.key);
    this.onApply();
  }

  // Parent form
  parentForm = input.required<FormGroup>();

  // Emits the final form result
  apply = output<any>();
    


  ngOnInit() {
    this.buildForm();
  }


  /** Build dynamic form structure */
  private buildForm(): void {
    const form = this.parentForm();

    for (const field of this.config()) {

      // period controls building in period select component
      if (field.type === 'period') {
        continue;
      }
      form.addControl(field.controlName, new FormControl(
        field.defaultValue ?? '',
        field.required ? Validators.required : []
      ));
    }
  }

  /** Emit form data when user clicks Apply */
  onApply() {
    this.apply.emit(this.parentForm()?.value);
  }

  /** Resolve select dropdown items (supports arrays and signals) */
  resolveOptions(field: FilterField): ISelectItem[] {
    if (!field.options) return [];

    return typeof field.options === 'function'
      ? (field.options as Signal<ISelectItem[]>)()
      : field.options;
  }
}