import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { finalize } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { DocTypeDisplayName, DocumentType } from '../doc-create/doc-cerate.enum';
import { SettingsField, SettingsNewFieldComponent } from './settings-new-field.component';

interface NumberSetting {
  docType: DocumentType;
  initialIndex: number | null;
  editable: boolean;
}

const maximum = 2_147_483_646;

@Component({
  selector: 'app-business-document-numbering',
  standalone: true,
  imports: [ButtonComponent, SettingsNewFieldComponent],
  styleUrl: './business-settings-section.scss',
  styles: [':host { display:block; }'],
  template: `
    <section class="business-detail-section" aria-label="מספור מסמכים">
      <header class="business-detail-heading">
        <h4>מספור מסמכים</h4>
        @if (!editing() && rows().length) {
          <app-p-button buttonText="עריכת מספור מסמכים" icon="pi pi-pen-to-square" [iconOnly]="true"
            [variant]="'text'" [severity]="'info'" [buttonSize]="iconSize" [disabled]="loading() || !hasEditableRows()"
            (onButtonClicked)="beginEdit()" />
        }
      </header>
      @if (loading()) { <p role="status">טוען מספור מסמכים…</p> }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (!loading() && !rows().length) {
        <app-p-button buttonText="טעינה מחדש" [buttonSize]="buttonSize" (onButtonClicked)="load()" />
      }
      @if (saved()) { <p role="status">מספור המסמכים נשמר.</p> }
      @if (rows().length) {
        <div class="business-detail-fields">
          @for (row of rows(); track row.docType) {
            <app-new-settings-field [group]="form" [field]="fields[row.docType]"
              [readonly]="!editing() || !row.editable" [locked]="!row.editable" />
          }
        </div>
      }
      @if (editing()) {
        <div class="business-detail-actions">
          <app-p-button buttonText="שמירה" [buttonSize]="buttonSize" [buttonColor]="saveColor"
            [disabled]="saving() || form.invalid" [isLoading]="saving()" (onButtonClicked)="save()" />
          <app-p-button buttonText="ביטול" [buttonSize]="buttonSize" [buttonColor]="cancelColor"
            [disabled]="saving()" (onButtonClicked)="cancel()" />
        </div>
      }
    </section>
  `,
})
export class BusinessDocumentNumberingComponent implements OnInit {
  private static nextId = 0;
  readonly businessNumber = input.required<string>();
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly url = environment.apiUrl + 'documents/initial-number-settings';
  private readonly fieldPrefix = 'document-number-' + ++BusinessDocumentNumberingComponent.nextId + '-';
  readonly fields = Object.fromEntries(Object.entries(DocTypeDisplayName).map(([type, label]) => [
    type, { key: this.fieldPrefix + type, label, positiveIntegerMax: maximum },
  ])) as Record<DocumentType, SettingsField>;
  readonly form = new FormGroup(Object.fromEntries(Object.values(this.fields).map(({key}) => [
    key, new FormControl<number | null>(null, [
      Validators.required, Validators.min(1), Validators.max(maximum), Validators.pattern(/^\d+$/),
    ]),
  ])));
  readonly iconSize = ButtonSize.ICON;
  readonly buttonSize = ButtonSize.AUTO;
  readonly saveColor = ButtonColor.BLACK;
  readonly cancelColor = ButtonColor.WHITE_BORDER;
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly saved = signal(false);
  readonly error = signal('');
  readonly editing = signal(false);
  readonly rows = signal<NumberSetting[]>([]);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.http.get<NumberSetting[]>(this.url, { params: { issuerBusinessNumber: this.businessNumber() } })
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false)))
      .subscribe({
        next: rows => { this.rows.set(rows); this.resetForm(); },
        error: () => this.error.set('לא ניתן לטעון את מספור המסמכים.'),
      });
  }

  hasEditableRows(): boolean {
    return this.rows().some(row => row.editable);
  }

  beginEdit(): void {
    this.saved.set(false);
    this.error.set('');
    this.editing.set(true);
  }

  cancel(): void {
    this.editing.set(false);
    this.error.set('');
    this.resetForm();
  }

  save(): void {
    if (this.saving() || !this.editing() || this.form.invalid) return;
    const changes = this.rows().filter(row => row.editable)
      .map(row => ({ row, value: this.form.controls[this.fields[row.docType].key].value }))
      .filter(({ row, value }) => value !== row.initialIndex)
      .map(({ row, value }) => ({ docType: row.docType, initialIndex: value }));
    if (!changes.length) { this.cancel(); return; }

    this.error.set('');
    this.saving.set(true);
    this.form.disable();
    this.http.patch<NumberSetting[]>(this.url, { issuerBusinessNumber: this.businessNumber(), changes })
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => {
        this.saving.set(false);
        this.applyEditableState();
      })).subscribe({
        next: updated => {
          this.rows.update(rows => rows.map(row => updated.find(item => item.docType === row.docType) ?? row));
          this.editing.set(false);
          this.resetForm();
          this.saved.set(true);
        },
        error: (error: HttpErrorResponse) => {
          if (error.status === 409) {
            this.editing.set(false);
            this.rows.set([]);
            this.load();
            this.error.set('המספור השתנה בזמן העריכה. השינויים לא נשמרו.');
          } else {
            this.error.set('שמירת מספור המסמכים נכשלה. אפשר לנסות שוב.');
          }
        },
      });
  }

  private resetForm(): void {
    this.form.reset(Object.fromEntries(this.rows().map(row => [this.fields[row.docType].key, row.initialIndex])));
    this.applyEditableState();
  }

  private applyEditableState(): void {
    this.form.disable();
    for (const row of this.rows()) {
      if (row.editable) this.form.controls[this.fields[row.docType].key].enable();
    }
  }
}
