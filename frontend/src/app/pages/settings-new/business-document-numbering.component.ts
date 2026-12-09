import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { finalize } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { InputTextComponent } from '../../components/input-text/input-text.component';
import { DocTypeDisplayName, DocumentType } from '../doc-create/doc-cerate.enum';

interface NumberSetting {
  docType: DocumentType;
  initialIndex: number | null;
  editable: boolean;
}

const maximum = 2_147_483_646;

@Component({
  selector: 'app-business-document-numbering',
  standalone: true,
  imports: [ButtonComponent, InputTextComponent],
  template: `
    <section class="numbering" aria-label="מספור מסמכים">
      <app-p-button [buttonText]="open() ? 'סגירת מספור מסמכים' : 'מספור מסמכים'"
        [buttonColor]="buttonColor" [buttonSize]="buttonSize" [disabled]="saving() || loading()"
        (onButtonClicked)="toggle()" />
      @if (open()) {
        @if (loading()) { <p role="status">טוען מספור מסמכים…</p> }
        @if (error()) { <p role="alert">{{ error() }}</p> }
        @if (saved()) { <p role="status">המספר ההתחלתי נשמר.</p> }
        @if (rows(); as settings) {
          @for (row of settings; track row.docType) {
            <div class="numbering-row">
              <strong>{{ labels[row.docType] }}</strong>
              @if (editing() === row.docType) {
                <app-input-text [parentForm]="form" [controlName]="fieldId" type="number"
                  [min]="1" [max]="maxNumber" [step]="1" labelText="מספר התחלתי" />
                <div class="numbering-actions">
                  <app-p-button buttonText="שמירה" [buttonSize]="buttonSize"
                    [disabled]="form.invalid || saving()" [isLoading]="saving()" (onButtonClicked)="save(row)" />
                  <app-p-button buttonText="ביטול" [buttonSize]="buttonSize" [buttonColor]="buttonColor"
                    [disabled]="saving()" (onButtonClicked)="editing.set(null)" />
                </div>
              } @else {
                <span>מספר התחלתי: {{ row.initialIndex ?? '—' }}</span>
                @if (row.editable) {
                  <app-p-button [buttonText]="'תיקון מספור: ' + labels[row.docType]" [buttonSize]="buttonSize"
                    [buttonColor]="buttonColor" [disabled]="saving()" (onButtonClicked)="edit(row)" />
                } @else {
                  <span>המספור נעול לשינוי</span>
                }
              }
            </div>
          } @empty {
            <p>טרם נשמר מספור התחלתי לעסק. הגדרת המספור נעשית במסך הפקת מסמך.</p>
          }
        }
      }
    </section>
  `,
  styles: [`
    .numbering { margin-top: 16px; }
    .numbering-row { display: grid; justify-items: start; gap: 8px; margin-top: 12px; }
    .numbering-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  `],
})
export class BusinessDocumentNumberingComponent {
  private static nextId = 0;
  readonly fieldId = 'initial-document-number-' + ++BusinessDocumentNumberingComponent.nextId;
  readonly businessNumber = input.required<string>();
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly url = environment.apiUrl + 'documents/initial-number-settings';
  readonly labels = DocTypeDisplayName;
  readonly maxNumber = maximum;
  readonly buttonColor = ButtonColor.WHITE_BORDER;
  readonly buttonSize = ButtonSize.AUTO;
  readonly open = signal(false);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly saved = signal(false);
  readonly error = signal('');
  readonly rows = signal<NumberSetting[] | null>(null);
  readonly editing = signal<DocumentType | null>(null);
  private readonly initialIndex = new FormControl<number | null>(null, [
    Validators.required, Validators.min(1), Validators.max(maximum), Validators.pattern(/^\d+$/),
  ]);
  readonly form = new FormGroup({ [this.fieldId]: this.initialIndex });

  toggle(): void {
    if (this.saving() || this.loading()) return;
    this.open.update(open => !open);
    this.resetFeedback();
    this.editing.set(null);
    if (!this.open()) return;
    this.rows.set(null);
    this.loading.set(true);
    this.http.get<NumberSetting[]>(this.url, { params: { issuerBusinessNumber: this.businessNumber() } })
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false)))
      .subscribe({
        next: rows => this.rows.set(rows),
        error: () => this.error.set('לא ניתן לטעון את מספור המסמכים. אפשר לסגור ולפתוח שוב.'),
      });
  }

  edit(row: NumberSetting): void {
    this.resetFeedback();
    this.form.reset({ [this.fieldId]: row.initialIndex });
    this.editing.set(row.docType);
  }

  save(row: NumberSetting): void {
    const initialIndex = this.initialIndex.value;
    if (this.saving() || this.form.invalid || initialIndex == null || this.editing() !== row.docType) return;
    this.resetFeedback();
    this.saving.set(true);
    this.form.disable();
    this.http.patch<NumberSetting>(this.url + '/' + row.docType, {
      issuerBusinessNumber: this.businessNumber(), initialIndex,
    }).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => {
      this.form.enable();
      this.saving.set(false);
    })).subscribe({
      next: updated => {
        this.replaceRow(updated);
        this.editing.set(null);
        this.saved.set(true);
      },
      error: (error: HttpErrorResponse) => {
        if (error.status === 409) {
          this.replaceRow({ ...row, editable: false });
          this.editing.set(null);
          this.error.set('לא ניתן לשנות את המספור לסוג המסמך הזה.');
        } else {
          this.error.set('שמירת המספר ההתחלתי נכשלה. אפשר לנסות שוב.');
        }
      },
    });
  }

  private replaceRow(updated: NumberSetting): void {
    this.rows.update(rows => rows?.map(row => row.docType === updated.docType ? updated : row) ?? null);
  }

  private resetFeedback(): void {
    this.error.set('');
    this.saved.set(false);
  }
}
