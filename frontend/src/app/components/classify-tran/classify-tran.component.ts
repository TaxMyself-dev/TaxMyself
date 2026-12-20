import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, DestroyRef, untracked, output, signal } from '@angular/core';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { DialogModule } from 'primeng/dialog';
import { CheckboxModule } from 'primeng/checkbox';
import { ToastModule } from 'primeng/toast';
import { catchError, EMPTY, finalize, Subscription } from 'rxjs';
import { TransactionsService } from 'src/app/pages/transactions/transactions.page.service';
import { AuthService } from 'src/app/services/auth.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { GenericService } from 'src/app/services/generic.service';
import { displayColumnsExpense, inputsSize } from 'src/app/shared/enums';
import { IRowDataTable, ISelectItem, ISubCategory } from 'src/app/shared/interface';
import { ButtonComponent } from "../button/button.component";
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { InputDateComponent } from '../input-date/input-date.component';
import { InputSelectComponent } from "../input-select/input-select.component";
import { InputTextComponent } from '../input-text/input-text.component';
import { LeftPanelComponent } from "../left-panel/left-panel.component";


@Component({
  selector: 'app-classify-tran',
  templateUrl: './classify-tran.component.html',
  styleUrls: ['./classify-tran.component.scss'],
  imports: [
    LeftPanelComponent,
    InputSelectComponent,
    InputTextComponent,
    InputDateComponent,
    ButtonComponent,
    ToastModule,
    CheckboxModule,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    ConfirmDialogModule,
    DialogModule,
  ],
  standalone: true,
  providers: [ConfirmationService],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClassifyTranComponent {
  messageService = inject(MessageService);
  confirmationService = inject(ConfirmationService);
  transactionService = inject(TransactionsService);
  private readonly destroyRef = inject(DestroyRef);
  private categoriesRequest?: Subscription;
  private childrenRequest?: Subscription;
  readonly catalogError = signal(false);
  authService = inject(AuthService);
  genericService = inject(GenericService);
  formBuilder = inject(FormBuilder);

  // Inputs / Outputs
  isVisible = input<boolean>(false);
  incomeMode = input<boolean>(false);
  visibleChange = output<{ visible: boolean; data: boolean }>();
  openAddCategoryClicked = output<{ state: boolean; subCategoryMode: boolean; data: IRowDataTable }>();
  openAddSubCategoryClicked = output<{ state: boolean; subCategoryMode: boolean; data: IRowDataTable; category: string }>();
  rowData = input<IRowDataTable>();

  /** Subtitle: business name in quotes when classifying a row, else default description. */
  classifyPanelSubtitle = computed(() => {
    const name = this.rowData()?.['name'];
    return name ? `"${name}"` : 'מיפוי העסקאות שלך מאפשר סדר והפקת דוחות תקינים למע\'\'מ ומס הכנסה';
  });

  // Signals
  isLoading = signal<boolean>(false);
  categoryList = signal<ISelectItem[]>([]);
  groupedSubCategory = signal([{ label: '', items: [] }]);
  originalSubCategoryList = signal<ISubCategory[]>([]);
  selectedSubCategory = signal<ISubCategory | null>(null);
  /** Toggle to force subcategory select to re-create after list refresh (fixes selection of newly added subcategory). */
  showSubCategorySelect = signal(true);
  showAdvancedSection = signal(false);

  // ── Late-arrival period dialog (natural period locked) ─────────────────
  lockedPeriodDialogVisible = signal<boolean>(false);
  lockedPeriodNatural = signal<string>('');
  lockedPeriodOptions = signal<string[]>([]);
  lockedPeriodPicked = signal<string>('');
  /** Form payload we paused mid-flight when the 423 came back — re-sent
   *  with `targetPeriodLabel` once the user picks an alternative. */
  private pendingClassifyFormData: any = null;

  /** Dropdown options for the businessNumber override. Reuses the canonical
   *  businesses list from GenericService, which carries the human-readable
   *  businessName (display) paired with the businessNumber (form value). */
  businessOptions = this.genericService.businessSelectItems;

  // UI constants
  buttonSize = ButtonSize;
  buttonColor = ButtonColor;
  inputsSize = inputsSize;
  readonly displayHebrew = displayColumnsExpense;

  orderedKeys: string[] = [
    'categoryName',
    'subCategoryName',
    'isRecognized',
    'isEquipment',
    'taxPercent',
    'vatPercent',
    'reductionPercent',
  ];

  // FORM
  myForm: FormGroup;

  // Computed display for subcategory details
  selectedSubCategoryEntries = computed(() => {
    const subCat = this.selectedSubCategory();
    if (!subCat) return [];

    const isExpense = subCat.isRecognized;
    return this.orderedKeys
      .filter((key) => key in subCat)
      .filter((key) => {
        if (isExpense === false) return key === 'categoryName' || key === 'subCategoryName';
        return true;
      })
      .map((key) => ({
        key,
        value: subCat[key as keyof ISubCategory],
      }));
  });

  constructor() {
    this.myForm = this.formBuilder.group({
      categoryName: ['', Validators.required],
      subCategoryName: ['', Validators.required],
      isSingleUpdate: [false],
      privateOverride: [false],
      isRecognized: [false],
      isEquipment: [false],
      taxPercent: [null, [Validators.min(0), Validators.max(100)]],
      vatPercent: [null, [Validators.min(0), Validators.max(100)]],
      reductionPercent: [null, [Validators.min(0), Validators.max(100)]],
      isExpense: [false],
      // New advanced classification fields
      startDate: [null],
      endDate: [null],
      minSum: [null],
      maxSum: [null],
      comment: [null],
      commentMatchType: ['equals'],
      // Business attribution override. Defaults to the row's current value
      // (synced from the bill); user may switch to another of their businesses.
      businessNumber: [null, Validators.required],
      // UX shortcut: marks the transaction as VAT-exempt by forcing vatPercent
      // to 0 on submit. Not sent to the backend — the resulting vatPercent is.
      noVat: [false],
    });
    this.toggleDetailControls(false);
    const business = this.myForm.get('businessNumber')!;
    business.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.refreshCatalog());
    let previousRow: IRowDataTable | undefined;
    let previousMode: boolean | undefined;
    effect(() => {
      const row = this.rowData();
      const options = this.businessOptions();
      const income = this.incomeMode();
      untracked(() => {
        const sameRow = row === previousRow && previousMode === income;
        previousRow = row;
        previousMode = income;
        const raw = row?.['__businessNumberRaw'] ?? row?.businessNumber;
        const match = (number: unknown) => options.find(o => String(o.value) === String(number))?.value;
        if (sameRow && business.value && match(business.value)) return;
        const target = options.length === 1 ? options[0].value
          : match(raw) ?? (raw ? null : match(this.authService.getActiveBusinessNumber())) ?? null;
        business.setValue(target, { emitEvent: false });
        if (!target && options.length > 1) this.showAdvancedSection.set(true);
        this.refreshCatalog();
      });
    });
    let lastRefresh = this.transactionService.categoryListRefreshTrigger();
    effect(() => {
      const refresh = this.transactionService.categoryListRefreshTrigger();
      if (refresh === lastRefresh) return;
      lastRefresh = refresh;
      untracked(() => this.refreshCatalog(true));
    });
  }

  // =========================== FORM ACTIONS ===========================

  onVisibleChange(visible: boolean) {
    this.visibleChange.emit({ visible, data: false });
  }

  classifyTransaction(): void {
    if (this.myForm.invalid || !this.selectedSubCategory() || this.isLoading()) return;
    this.isLoading.set(true);
    const raw = this.myForm.getRawValue() as any;
    const isSingle = !!raw.isSingleUpdate;
    const formData: any = {
      externalTransactionId: this.rowData().externalTransactionId,
      name: this.rowData().name,
      billName: this.rowData().billName,
      category: raw.categoryName,
      subCategory: raw.subCategoryName,
      subCategoryId: this.selectedSubCategory()?.id,
      isSingleUpdate: isSingle,
      businessNumber: raw.businessNumber ?? null,
    };

    // Report scope comes from the chosen subcategory (P&L vs annual-only).
    const reportScope = this.selectedSubCategory()?.reportScope ?? 'pnl';

    if (isSingle) {
      const privateOverride = this.canMarkPrivate() && raw.privateOverride === true;
      Object.assign(formData, {
        privateOverride,
        isRecognized: !privateOverride && !!raw.isRecognized,
        vatPercent: privateOverride ? 0 : +(raw.vatPercent ?? 0),
        taxPercent: privateOverride ? 0 : +(raw.taxPercent ?? 0),
        isEquipment: !privateOverride && !!raw.isEquipment,
        reductionPercent: privateOverride ? 0 : +(raw.reductionPercent ?? 0),
        isExpense: !privateOverride && !!raw.isExpense,
        reportScope,
      });
    } else {
      Object.assign(formData, {
        startDate: raw.startDate,
        endDate: raw.endDate,
        minSum: raw.minSum,
        maxSum: raw.maxSum,
        comment: raw.comment,
        matchType: raw.commentMatchType,
        isRecognized: !!raw.isRecognized,
        vatPercent: +(raw.vatPercent ?? 0),
        taxPercent: +(raw.taxPercent ?? 0),
        isEquipment: !!raw.isEquipment,
        reductionPercent: +(raw.reductionPercent ?? 0),
        isExpense: !!raw.isExpense,
        reportScope,
      });
    }

    console.log('🚀 classifyTransaction formData:', formData);

    this.sendClassification(formData);
  }

  private sendClassification(formData: any): void {
    const raw = this.myForm.getRawValue();
    if (raw.businessNumber !== formData.businessNumber || raw.categoryName !== formData.category ||
        raw.subCategoryName !== formData.subCategory || this.selectedSubCategory()?.id !== formData.subCategoryId) {
      this.isLoading.set(false);
      return;
    }
    this.transactionService
      .addClassifiction(formData)
      .pipe(
        catchError((err) => {
          // 423 Locked — backend distinguishes two locked-report cases via
          // the `type` field on the error body:
          //   blocked_report_submitted → existing classified transaction whose
          //       report has already been submitted (immutable). Single info
          //       dialog, no accept action.
          //   natural_period_locked    → a NEW classification attempt whose
          //       natural period is already submitted. We offer the next few
          //       open periods so the user can reassign.
          if (err.status === 423 && err.error?.type === 'natural_period_locked') {
            this.isLoading.set(false);
            this.lockedPeriodNatural.set(err.error?.naturalPeriod ?? '');
            this.lockedPeriodOptions.set(Array.isArray(err.error?.availablePeriods) ? err.error.availablePeriods : []);
            this.lockedPeriodPicked.set(this.lockedPeriodOptions()[0] ?? '');
            this.pendingClassifyFormData = formData;
            this.lockedPeriodDialogVisible.set(true);
            return EMPTY;
          }
          if (err.status === 423 || err.error?.type === 'blocked_report_submitted') {
            this.isLoading.set(false);
            this.confirmationService.confirm({
              key: 'classifyTranLocked',
              message: err.error?.message ?? 'התנועה שייכת לדוח שכבר דווח לרשויות המס ולא ניתן לשנות את הסיווג שלה.',
              header: 'התנועה נעולה',
              icon: 'pi pi-lock',
              rejectVisible: false,
              acceptButtonProps: { severity: 'contrast', label: 'הבנתי' },
              accept: () => {},
            });
            return EMPTY;
          }
          if (err.status === 409 && ['confirm_override', 'confirm_rule_override'].includes(err.error?.type)) {
            this.isLoading.set(false);
            const isRuleOverride = err.error?.type === 'confirm_rule_override';
            this.confirmationService.confirm({
              message: isRuleOverride
                ? (err.error?.message ?? 'קיים כלל סיווג למוסד זה. האם ברצונך לדרוס אותו?')
                : 'לתנועה כבר קיים סיווג. האם להחליף אותו בסיווג החדש?',
              header: isRuleOverride ? 'אישור דריסת כלל סיווג' : 'אישור דריסת סיווג',
              acceptLabel: 'כן, דרוס',
              rejectLabel: 'ביטול',
              accept: () => {
                this.isLoading.set(true);
                this.sendClassification({ ...formData, confirmOverride: true });
              },
            });
            return EMPTY;
          }
          console.error('Error classify transaction', err);
          const errorDetail = err.error?.message ?? 'מיפוי התנועה נכשל';
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: errorDetail,
            life: 5000,
            key: 'br',
          });
          return EMPTY;
        }),
        finalize(() => this.isLoading.set(false))
      )
      .subscribe(() => {
        this.visibleChange.emit({ visible: false, data: true });
        this.messageService.add({
          severity: 'success',
          summary: 'Success',
          detail: 'מיפוי התנועה בוצע בהצלחה',
          life: 3000,
          key: 'br',
        });
      });
  }


  /** "אישור" inside the locked-period dialog — resend the paused
   *  classification with the chosen period as `targetPeriodLabel`. */
  onLockedPeriodConfirm(): void {
    const picked = this.lockedPeriodPicked();
    if (!picked || !this.pendingClassifyFormData) {
      this.lockedPeriodDialogVisible.set(false);
      return;
    }
    const retryPayload = { ...this.pendingClassifyFormData, targetPeriodLabel: picked };
    this.lockedPeriodDialogVisible.set(false);
    this.pendingClassifyFormData = null;
    this.isLoading.set(true);
    this.sendClassification(retryPayload);
  }


  /** "ביטול" — drop the paused payload, close the dialog, return to form. */
  onLockedPeriodCancel(): void {
    this.lockedPeriodDialogVisible.set(false);
    this.pendingClassifyFormData = null;
  }


  // =========================== CATEGORY LOGIC ===========================
  private clearChildren(): void {
    this.childrenRequest?.unsubscribe();
    this.onLockedPeriodCancel();
    this.selectedSubCategory.set(null);
    this.originalSubCategoryList.set([]);
    this.groupedSubCategory.set([]);
    this.myForm.patchValue({
      subCategoryName: '', privateOverride: false, noVat: false, isRecognized: false, isEquipment: false,
      taxPercent: null, vatPercent: null, reductionPercent: null, isExpense: !this.incomeMode(),
    });
  }

  refreshCatalog(keepCategory = false): void {
    this.categoriesRequest?.unsubscribe();
    this.catalogError.set(false);
    this.clearChildren();
    const business = this.myForm.get('businessNumber')!.value;
    const category = keepCategory && this.myForm.get('categoryName')!.value;
    this.myForm.patchValue({ categoryName: '' });
    this.categoryList.set([]);
    if (!business) return;
    this.categoriesRequest = this.transactionService.getClassificationCategories(String(business), !this.incomeMode())
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: items => {
          this.categoryList.set(items);
          if (category && items.some(item => item.value === category)) {
            this.myForm.patchValue({ categoryName: category });
            this.getSubCategory(category, true);
          }
        },
        error: () => this.catalogError.set(true),
      });
  }

  getSubCategory(category: string | boolean, recreate = false): void {
    this.clearChildren();
    this.catalogError.set(false);
    const business = this.myForm.get('businessNumber')!.value;
    if (!business || typeof category !== 'string' || !this.categoryList().some(c => c.value === category)) return;
    this.childrenRequest = this.transactionService.getClassificationSubCategories(String(business), category, !this.incomeMode())
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: rows => {
          this.originalSubCategoryList.set(rows);
          this.groupedSubCategory.set([false, true].map(equipment => ({
            label: equipment ? 'רכוש קבוע' : this.incomeMode() ? 'הכנסות' : 'הוצאות שוטפות',
            items: rows.filter(row => !!row.isEquipment === equipment)
              .map(row => ({ name: row.subCategoryName, value: row.subCategoryName })),
          })).filter(group => group.items.length));
          if (recreate) {
            this.showSubCategorySelect.set(false);
            setTimeout(() => this.showSubCategorySelect.set(true), 0);
          }
        },
        error: () => this.catalogError.set(true),
      });
  }

  private categoryRow(): IRowDataTable {
    return { ...this.rowData(), __businessNumberRaw: this.myForm.get('businessNumber')!.value };
  }

  openAddCategory(): void {
    if (!this.myForm.get('businessNumber')!.value) return;
    this.openAddCategoryClicked.emit({ state: true, subCategoryMode: false, data: this.categoryRow() });
  }

  openAddSubCategory(event: { state: true; subCategoryMode: true }): void {
    if (!this.myForm.get('categoryName')!.value) return;
    this.openAddSubCategoryClicked.emit({
      state: event.state,
      subCategoryMode: event.subCategoryMode,
      data: this.categoryRow(),
      category: this.myForm.get('categoryName')?.value,
    });
  }

  canMarkPrivate(): boolean {
    const category = this.selectedSubCategory();
    return !this.incomeMode() && !!category?.isExpense &&
      (category.reportScope ?? 'pnl') === 'pnl';
  }

  onCheckboxClicked(event: any): void {
    this.myForm.patchValue({ isSingleUpdate: event.checked, ...(event.checked ? {} : { privateOverride: false }) });
    this.toggleDetailControls(!!event.checked);
  }

  subCategorySelected(event: string | boolean): void {
    this.myForm.patchValue({ privateOverride: false });
    this.selectedSubCategory.set(this.originalSubCategoryList().find((item) => item.subCategoryName === event) || null);
    const sub = this.selectedSubCategory();
    if (sub) {
      this.myForm.patchValue({
        isRecognized: sub.isRecognized,
        isEquipment: sub.isEquipment,
        taxPercent: sub.taxPercent ?? null,
        vatPercent: sub.vatPercent ?? null,
        reductionPercent: sub.reductionPercent ?? null,
        // Picking a new subcategory loads its defaults — clear any prior no-VAT toggle.
        noVat: false,
      });
      this.toggleDetailControls(!!this.myForm.get('isSingleUpdate')?.value);
    }
  }

  /**
   * Toggling "ללא מע״מ" forces vatPercent to 0; unchecking restores the
   * subcategory's default VAT. The submitted DTO reads vatPercent directly,
   * so no backend change is needed beyond what already happens on classify.
   */
  onNoVatToggle(event: { checked?: boolean }): void {
    if (event?.checked) {
      this.myForm.patchValue({ vatPercent: 0 });
    } else {
      const sub = this.selectedSubCategory();
      this.myForm.patchValue({ vatPercent: sub?.vatPercent ?? null });
    }
  }

  private toggleDetailControls(enable: boolean): void {
    const keys = ['isRecognized', 'isEquipment', 'taxPercent', 'vatPercent', 'reductionPercent', 'isExpense'];
    keys.forEach((k) => {
      const c = this.myForm.get(k);
      if (!c) return;
      if (enable) c.enable({ emitEvent: false });
      else c.disable({ emitEvent: false });
    });
  }
}


// @Component({
//   selector: 'app-classify-tran',
//   templateUrl: './classify-tran.component.html',
//   styleUrls: ['./classify-tran.component.scss'],
//   imports: [LeftPanelComponent, InputSelectComponent, ButtonComponent, ToastModule, CheckboxModule, CommonModule, ReactiveFormsModule],
//   standalone: true,
//   changeDetection: ChangeDetectionStrategy.OnPush,
//   // providers: [MessageService],
// })
// export class ClassifyTranComponent implements OnInit {

//   messageService = inject(MessageService);
//   transactionService = inject(TransactionsService);
//   expenseDataService = inject(ExpenseDataService);

//   formBuilder = inject(FormBuilder);
//   isVisible = input<boolean>(false);
//   incomeMode = input<boolean>(false);
//   visibleChange = output<{visible: boolean, data: boolean}>();
//   classifyTranButtonClicked = output<any>();
//   openAddCategoryClicked = output<{ state: boolean; subCategoryMode: boolean }>();
//   openAddSubCategoryClicked = output<{ state: boolean; subCategoryMode: boolean, category: string }>();
//   rowData = input<IRowDataTable>();
//   isLoading: WritableSignal<boolean> = signal(false);
//   categoryList = signal<ISelectItem[]>([]);
//   groupedSubCategory = signal([{ label: "", items: [] }]);
//   originalSubCategoryList = signal<IGetSubCategory[]>([]);
//   selectedSubCategory = signal<IGetSubCategory | null>(null);
//   // selectedSubCategoryEntries: any
//   // userData: IUserData;

//   buttonSize = ButtonSize;
//   inputsSize = inputsSize;
//   myForm: FormGroup;

//   readonly displayHebrew = displayColumnsExpense;

//   orderedKeys: string[] = [
//     'categoryName',
//     'subCategoryName',
//     'isRecognized',
//     'isEquipment',
//     'taxPercent',
//     'vatPercent',
//     'reductionPercent'

//   ];

//   selectedSubCategoryEntries = computed(() => {
//     const subCat = this.selectedSubCategory();
//     if (!subCat) return [];

//     const isExpense = subCat.isRecognized;

//     return this.orderedKeys
//       .filter((key) => key in subCat)
//       .filter((key) => {
//         // if not an expense, only show name keys
//         if (isExpense === false) {
//           return key === 'categoryName' || key === 'subCategoryName';
//         }
//         return true; // if it's an expense, show all keys
//       })
//       .map((key) => ({
//         key,
//         value: subCat[key as keyof IGetSubCategory],
//       }));
//   });


//   constructor() {
//     this.myForm = this.formBuilder.group({
//       categoryName: new FormControl(
//         '', [Validators.required]
//       ),
//       subCategoryName: new FormControl(
//         '', [Validators.required]
//       ),
//       isSingleUpdate: new FormControl(
//         false, []
//       ),
//       isRecognized: new FormControl(false, []),
//       isEquipment: new FormControl(false, []),
//       taxPercent: new FormControl<number | null>(null, [Validators.min(0), Validators.max(100)]),
//       vatPercent: new FormControl<number | null>(null, [Validators.min(0), Validators.max(100)]),
//       reductionPercent: new FormControl<number | null>(null, [Validators.min(0), Validators.max(100)]),
//       isExpense: new FormControl(false, []),
//     });
//     this.toggleDetailControls(false);
//   }

//   ngOnInit() {
//     this.getCategories();
//     this.categoryList = this.transactionService.categories;
//   }

//   onVisibleChange(visible: boolean) {
//     this.visibleChange.emit({visible: visible, data: false});
//   }

//   classifyTransaction(event: any): void {
//     this.isLoading.set(true);
//     const raw = this.myForm.getRawValue() as any;
//     const isSingle = !!raw.isSingleUpdate;
//     const category = raw.categoryName;
//     const subCategory = raw.subCategoryName;
//     let formData: any;
//     if (!isSingle) {
//       formData = {
//         id: this.rowData().id as number,
//         isSingleUpdate: false,
//         name: this.rowData().name as string,
//         billName: this.rowData().billName as string,
//         category,
//         subCategory,
//       };
//     } else {
//       formData = {
//         id: this.rowData().id as number,
//         isSingleUpdate: true,
//         name: this.rowData().name as string,
//         billName: this.rowData().billName as string,
//         category,
//         subCategory,
//         isRecognized: !!raw.isRecognized,
//         vatPercent: +(raw.vatPercent ?? 0),
//         taxPercent: +(raw.taxPercent ?? 0),
//         isEquipment: !!raw.isEquipment,
//         reductionPercent: +(raw.reductionPercent ?? 0),
//         isExpense: !!raw.isExpense,
//       };
//     }
//     console.log("🚀 ~ ClassifyTranComponent ~ classifyTransaction ~ formData:", formData)

//     this.transactionService.addClassifiction(formData)
//     .pipe(
//       catchError((err) => {
//         console.log("error in classify transaction", err);
//         // this.isLoading.set(false);
//         this.messageService.add({
//           severity: 'error',
//           summary: 'Error',
//           sticky: true, 
//           detail:"מיפוי התנועה נכשל",
//           life: 3000,
//           key: 'br'
//         })
//         return EMPTY;
//       }),
//       finalize(() => {
//         this.isLoading.set(false);
//       }),
//     )
//     .subscribe((res) => {
//       console.log("res in classify transaction", res);
//      this.visibleChange.emit({visible: false, data: true} );
//       // this.messageService.add({ severity: 'success', summary: 'Success', detail: 'Transaction classified successfully', key: 'br' });
//       this.messageService.add({
//         severity: 'success',
//         summary: 'Success',
//         detail:"מיפוי התנועה בוצע בהצלחה",
//         life: 3000,
//         key: 'br'
//       })
    
//     }
//     )
//   }
  

//   getCategories(): void {
//     this.transactionService.getCategories(null, !this.incomeMode())
//       .subscribe((res) => {
//         console.log("category", res);
//       })
//   }

//   onChangeInputSelect(event: string): void {
//     console.log(event);
//     this.getSubCategory(event);
//   }

//   getSubCategory(event: string): void {
//     console.log("🚀 ~ ClassifyTranComponent ~ getSubCategory ~ event:", event)
//     this.myForm.patchValue({ 'subCategoryName': '' }); // reset subcategory when category changes for the change form to invlaid.
//     this.selectedSubCategory.set(null); // For hidden the details subCategory section.
//     const isEquipmentSubCategory = this.expenseDataService.getSubCategory(event, true, !this.incomeMode());
//     const notEquipmentSubCategory = this.expenseDataService.getSubCategory(event, false, !this.incomeMode());

//     zip(isEquipmentSubCategory, notEquipmentSubCategory)
//       .pipe(
//         tap(([isEquipmentSubCategory, notEquipmentSubCategory]) => {
//           this.originalSubCategoryList.set([...isEquipmentSubCategory, ...notEquipmentSubCategory]);
//           console.log("originalSubCategoryList", this.originalSubCategoryList());
//         }),
//         map(([isEquipmentSubCategory, notEquipmentSubCategory]) => {
//           console.log(isEquipmentSubCategory, notEquipmentSubCategory);

//           const isEquipmentSubCategoryList =
//             isEquipmentSubCategory?.map((item: any) => ({
//               name: item.subCategoryName,
//               value: item.subCategoryName
//             })
//             )

//           const notEquipmentSubCategoryList =
//             notEquipmentSubCategory?.map((item: any) => ({
//               name: item.subCategoryName,
//               value: item.subCategoryName
//             })
//             )
//           const group = [
//             {
//               label: "הוצאות שוטפות",
//               items: notEquipmentSubCategoryList
//             },
//             isEquipmentSubCategoryList.length > 0 ? {
//               label: "רכוש קבוע",
//               items: isEquipmentSubCategoryList
//             } : null,

//           ].filter(Boolean); // To remove null values

//           this.groupedSubCategory.set(group);
//           console.log("groupedSubCategory", this.groupedSubCategory());
          
//           return this.groupedSubCategory;
//         })
//       )
//       .subscribe((res) => {
//         console.log("combine sub category :", res());
//         console.log(this.groupedSubCategory());

//       })
//   }

//   openAddCategory(): void {
//     this.openAddCategoryClicked.emit({ state: true, subCategoryMode: false })
//   }

//   openAddSubCategory(event: { state: true, subCategoryMode: true }): void {
//     this.openAddSubCategoryClicked.emit({ state: event.state, subCategoryMode: event.subCategoryMode, category: this.myForm.get('categoryName')?.value })
//   }

//   onCheckboxClicked(event: any): void {
//     this.myForm.patchValue({'isSingleUpdate': event.checked});
//     this.toggleDetailControls(!!event.checked);
//   }

//   subCategorySelected(event: string): void {
//     this.selectedSubCategory.set(this.originalSubCategoryList().find((item) => item.subCategoryName === event));
//     const sub = this.selectedSubCategory();
//     if (sub) {
//       this.myForm.patchValue({
//         isRecognized: sub.isRecognized as boolean,
//         isEquipment: sub.isEquipment as boolean,
//         taxPercent: (sub as any).taxPercent ?? null,
//         vatPercent: (sub as any).vatPercent ?? null,
//         reductionPercent: (sub as any).reductionPercent ?? null,
//       });
//       const isSingle = this.myForm.get('isSingleUpdate')?.value as boolean;
//       this.toggleDetailControls(!!isSingle);
//     }
//   }

//   private toggleDetailControls(enable: boolean): void {
//     const keys = ['isRecognized','isEquipment','taxPercent','vatPercent','reductionPercent','isExpense'];
//     keys.forEach(k => {
//       const c = this.myForm.get(k);
//       if (!c) return;
//       if (enable) { c.enable({ emitEvent: false }); } else { c.disable({ emitEvent: false }); }
//     });
//   }


// }
