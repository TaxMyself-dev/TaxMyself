import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { InputDateComponent } from '../../components/input-date/input-date.component';
import { InputSelectComponent } from '../../components/input-select/input-select.component';
import { InputTextComponent } from '../../components/input-text/input-text.component';

export interface SettingsField {
  key: string;
  label: string;
  type?: string;
  positiveIntegerMax?: number;
  options?: { name: string | number; value: any }[];
}

@Component({
  selector: 'app-new-settings-field', standalone: true,
  imports: [CommonModule, ReactiveFormsModule, InputDateComponent, InputSelectComponent, InputTextComponent],
  template: `
    <div class="field" [formGroup]="group">
      @if (readonly) {
        <span class="label">{{ field.label }}
          @if (locked) { <i class="pi pi-lock field-lock" role="img" aria-label="נעול לעריכה"></i> }
        </span>
        <span class="value">{{ displayValue() }}</span>
      } @else if (field.positiveIntegerMax != null) {
        <app-input-text [parentForm]="group" [controlName]="field.key" [labelText]="field.label"
          type="number" [min]="1" [max]="field.positiveIntegerMax" [step]="1" />
      } @else if (field.type === 'date') {
        <app-input-date [parentForm]="group" [controlName]="field.key"
          [labelText]="field.label" placeholder="dd/mm/yyyy" size="new-settings-date" />
      } @else if (field.options) {
        <app-input-select [parentForm]="group" [controlName]="field.key"
          [items]="field.options" [labelText]="field.label" [ariaLabel]="field.label"
          placeholder="בחרו..." [filter]="true" [disabled]="disabled" size="new-settings-select"
          (onChangeInputSelect)="valueChanged.emit()" />
      } @else {
        <label [for]="uid">{{ field.label }}</label>
          <input [id]="uid" [type]="field.type || 'text'" [formControlName]="field.key"
            [placeholder]="'הזן ' + field.label + '...'" [attr.min]="field.type === 'number' ? 0 : null"
            [attr.max]="field.type === 'number' ? 100 : null" />
      }
      @if (!readonly && field.positiveIntegerMax == null && group.get(field.key)?.invalid && group.get(field.key)?.touched) {
        <small role="alert">{{ group.get(field.key)?.getError('israeliId') ?? (group.get(field.key)?.hasError('required') ? 'שדה חובה' : 'יש להזין ערך תקין') }}</small>
      }
    </div>`,
  styles: [`
    :host { display:block; min-width:0; }
    .field { display:flex; flex-direction:column; min-width:0; gap:4px; }
    label,.label { font-size:16px; line-height:19px; color:var(--new-text); }
    input { font:inherit; color:var(--new-text); background:var(--night-panel, white); min-width:0; width:100%; height:39px; outline:none; padding:9px 2px; border:0; border-bottom:1px solid var(--new-stroke); border-radius:0; }
    input::placeholder { color:var(--new-muted); }
    input:focus { border-color:var(--new-text); box-shadow:0 1px var(--new-text); }
    input[type=email],input[type=tel] { direction:ltr; text-align:right; }
    .value { min-height:39px; padding-top:10px; overflow-wrap:anywhere; }
    small { color:var(--night-red, #a12626); font-size:13px; }
    .field-lock { margin-inline-start:4px; color:var(--new-muted); font-size:12px; }
    :host ::ng-deep app-input-text .input-text-wrapper { gap:4px; }
    :host ::ng-deep app-input-text .input-label { margin:0; font:inherit; color:var(--new-text); }
    :host ::ng-deep app-input-text input { width:100%; height:39px; font:inherit; border:0; border-radius:0; border-bottom:1px solid var(--new-stroke); padding:9px 2px; text-align:right; }
    :host ::ng-deep app-input-select { display:block; min-width:0; width:100%; }
    :host ::ng-deep app-input-select .input-select-wrapper { gap:4px; }
    :host ::ng-deep app-input-select .input-label { padding:0; margin:0; font-size:16px; line-height:19px; font-weight:400; color:var(--new-text); }
    :host ::ng-deep app-input-select .p-select { width:100%; min-width:0; min-height:39px; border-radius:30px!important; border-color:var(--new-stroke)!important; background:var(--night-panel, white); }
    :host ::ng-deep app-input-select .p-select-label { min-width:0; font:inherit; color:var(--new-text); }
    :host ::ng-deep app-input-date .input-text-wrapper { width:100%; gap:4px; }
    :host ::ng-deep app-input-date .input-label { margin:0; font-size:16px; font-weight:400; }
    :host ::ng-deep app-input-date p-datepicker,:host ::ng-deep app-input-date .p-datepicker { width:100%; }
    :host ::ng-deep app-input-date input { width:100%!important; min-width:0!important; height:39px!important; border:1px solid var(--new-stroke)!important; border-radius:30px!important; padding:8px 12px!important; font:inherit!important; box-shadow:none!important; }
  `]
})
export class SettingsNewFieldComponent {
  private static nextId = 0;
  readonly uid = `new-settings-field-${SettingsNewFieldComponent.nextId++}`;
  @Input({ required: true }) group!: FormGroup;
  @Input({ required: true }) field!: SettingsField;
  @Input() readonly = false;
  @Input() locked = false;
  @Input() disabled = false;
  @Output() valueChanged = new EventEmitter<void>();
  displayValue(): string {
    const value = this.group.get(this.field.key)?.value;
    if (value === null || value === undefined || value === '') return '—';
    if (value instanceof Date) return value.toLocaleDateString('he-IL');
    return String(this.field.options?.find(option => option.value === value)?.name ?? value);
  }
}
