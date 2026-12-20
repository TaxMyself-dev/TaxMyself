import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LeftPanelComponent } from "../left-panel/left-panel.component";
import { ButtonComponent } from "../button/button.component";
import { InputSelectComponent } from "../input-select/input-select.component";
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule, FormControl } from '@angular/forms';
import { IRowDataTable, ISelectItem } from 'src/app/shared/interface';
import { inputsSize } from 'src/app/shared/enums';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { finalize } from 'rxjs';
import { TransactionsService } from 'src/app/pages/transactions/transactions.page.service';
import { MessageService } from 'primeng/api';

@Component({
  selector: 'app-account-association-dialog',
  templateUrl: './account-association-dialog.component.html',
  styleUrls: ['./account-association-dialog.component.scss'],
  standalone: true,
  imports: [LeftPanelComponent, ButtonComponent, InputSelectComponent, ReactiveFormsModule]
})

export class AccountAssociationDialogComponent {
  private readonly formBuilder = inject(FormBuilder);
  private readonly messageService = inject(MessageService);
  private readonly destroyRef = inject(DestroyRef);
  
  private readonly transactionService = inject(TransactionsService);
  isVisible = input<boolean>(false);
  accounts = input<ISelectItem[]>([]);
  rowData = input<IRowDataTable>(null);
  visibleChange = output<{visible: boolean, data: boolean}>();
  openAddBillClicked = output<boolean>();
  readonly isLoading = signal(false);

  buttonSize = ButtonSize;
  buttonColor = ButtonColor;
  inputsSize = inputsSize;

  myForm: FormGroup;

  constructor() {
    this.myForm = this.formBuilder.group({
      account: new FormControl(
        '', [Validators.required]
      ),
    });
  }

  onVisibleChange(visible: boolean): void {
    if (!this.isLoading()) this.visibleChange.emit({ visible, data: false });
  }

  associationPaymentMethod(bill: number): void {
    if (this.isLoading() || !this.myForm.valid || bill !== this.myForm.get('account').value) return;
    // Clear only this action's previous feedback on immediate retry.
    this.messageService.clear('association');
    const paymentIdentifierRaw = this.rowData()?.paymentIdentifier?.toString() ?? '';
    const paymentIdentifierDigits = paymentIdentifierRaw.replace(/\D/g, '');

    // Heuristic: CREDIT_CARD ids are shorter; BANK_ACCOUNT ids are longer.
    // Previously we required exact lengths (4/6) which breaks when ids come without leading zeros.
    const sourceType = this.rowData()?.['sourceType'];
    const paymentMethodType = sourceType === 'BANK_ACCOUNT' || sourceType === 'CREDIT_CARD'
      ? sourceType
      : paymentIdentifierDigits.length === 0
        ? undefined
        : paymentIdentifierDigits.length >= 5
          ? 'BANK_ACCOUNT'
          : 'CREDIT_CARD';

    if (!paymentMethodType) {
      this.messageService.add({
        severity: 'error',
        summary: 'שגיאה',
        detail: 'לא הצלחנו לזהות אוטומטית את סוג אמצעי התשלום עבור אמצעי התשלום שבחרת.',
        life: 5000,
        key: 'association',
      });
      return;
    }

    const sourceRecordId = this.rowData()?.['sourceRecordId'];
    this.isLoading.set(true);
    this.transactionService.addSource(bill, paymentIdentifierRaw, paymentMethodType,
      typeof sourceRecordId === 'number' ? sourceRecordId : undefined)
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.isLoading.set(false)))
      .subscribe({
        next: () => {
          this.visibleChange.emit({ visible: false, data: true });
          this.messageService.add({
            severity: 'success', summary: 'הצלחה', key: 'association', life: 3000,
            detail: 'אמצעי התשלום שויך לחשבון בהצלחה.',
          });
        },
        error: err => {
          this.messageService.add({
            severity: 'error', summary: 'שיוך אמצעי התשלום', key: 'association', life: 5000,
            detail: err?.status === 0
              ? 'אין חיבור לשרת. בדקו את החיבור לאינטרנט ונסו שוב.'
              : 'לא ניתן לשייך את אמצעי התשלום לחשבון. נסו שוב.',
          });
        },
      });
  }

  openAddBill(): void {
    if (!this.isLoading()) this.openAddBillClicked.emit(true);
  }
}
