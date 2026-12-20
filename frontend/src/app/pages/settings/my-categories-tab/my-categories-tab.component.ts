import { AuthService } from 'src/app/services/auth.service';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { CommonModule } from '@angular/common';
import { Component, computed, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Subject, catchError, forkJoin, switchMap, take, takeUntil } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { SelectModule } from 'primeng/select';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ToastModule } from 'primeng/toast';
import { DialogModule } from 'primeng/dialog';
import { CheckboxModule } from 'primeng/checkbox';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { ConfirmationService, MessageService } from 'primeng/api';
import { TransactionsService } from 'src/app/pages/transactions/transactions.page.service';
import { ExpenseDataService } from 'src/app/services/expense-data.service';
import { Business, IColumnDataTable, IMobileCardConfig, IRowDataTable, ISelectItem } from 'src/app/shared/interface';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';
import { GenericTableComponent } from 'src/app/components/generic-table/generic-table.component';

export interface UserRuleRow {
  createdBySource?: 'USER'|'SYSTEM'|null;
  updatedBySource?: 'USER'|'SYSTEM'|null;
  id: number;
  userId: string;
  transactionName: string;
  billId: number;
  billName: string | null;
  category: string;
  subCategory: string;
  vatPercent: number;
  taxPercent: number;
  reductionPercent: number;
  isEquipment: boolean;
  isRecognized: boolean;
  isExpense: boolean;
  startDate: string | null;
  endDate: string | null;
  minAbsSum: number | null;
  maxAbsSum: number | null;
  commentPattern: string | null;
  commentMatchType: 'equals' | 'contains';
  businessNumber: string | null;
  updatedAt: string;
}

export interface UserCategoryGroup {
  categoryName: string;
  userCategory: { id: number; categoryName: string; isExpense: boolean } | null;
  subCategories: Array<{
    id: number;
    subCategoryName: string;
    categoryName: string;
    taxPercent: number;
    vatPercent: number;
    reductionPercent: number;
    isEquipment: boolean;
    isRecognized: boolean;
    isExpense: boolean;
    necessity: string;
    isDefault?: boolean;
  }>;
}

@Component({
  selector: 'app-my-categories-tab',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    SelectModule,
    ConfirmDialogModule,
    ToastModule,
    DialogModule,
    CheckboxModule,
    InputNumberModule,
    InputTextModule,
    ButtonComponent,
    GenericTableComponent,
  ],
  templateUrl: './my-categories-tab.component.html',
  styleUrls: ['./my-categories-tab.component.scss'],
  providers: [ConfirmationService, MessageService],
})
export class MyCategoriesTabComponent {
  readonly authService = inject(AuthService);
  private ruleSubIds = new Map<string, number>();
  private transactionsService = inject(TransactionsService);
  private expenseDataService = inject(ExpenseDataService);
  private confirmationService = inject(ConfirmationService);
  private messageService = inject(MessageService);

  readonly buttonColor = ButtonColor;
  readonly buttonSize = ButtonSize;

  businesses = input<Business[]>([]);

  selectedBusinessNumber = signal<string | null>(null);
  rulesTableData = signal<IRowDataTable[]>([]);
  categoriesTableData = signal<IRowDataTable[]>([]);
  excludeDirect = signal(false);
  hasDirectCard = signal(false);
  savingCashflow = signal(false);
  cashflowLoaded = signal(false);
  cashflowError = signal('');

  loadCashflowPreference(): void {
    this.cashflowLoaded.set(false);
    this.transactionsService.getCashflowPreferences().subscribe({
      next: value => { this.hasDirectCard.set(value.hasDirectCard === true); this.excludeDirect.set(value.excludeDirectCardBankTransactionsFromCashflow); this.cashflowLoaded.set(true); this.cashflowError.set(''); },
      error: () => this.cashflowError.set('לא ניתן לטעון את הגדרת התזרים. נסו שוב.'),
    });
  }

  saveCashflowPreference(value: boolean): void {
    if (this.savingCashflow() || !this.cashflowLoaded()) return;
    const previous = this.excludeDirect();
    this.excludeDirect.set(value);
    this.savingCashflow.set(true);
    this.transactionsService.setCashflowPreferences(value).subscribe({
      next: result => { this.excludeDirect.set(result.excludeDirectCardBankTransactionsFromCashflow); this.savingCashflow.set(false); this.cashflowError.set(''); },
      error: () => { this.excludeDirect.set(previous); this.savingCashflow.set(false); this.cashflowError.set('ההגדרה לא נשמרה. נסו שוב.'); },
    });
  }

  loading = signal(false);
  errorText = signal<string | null>(null);

  // Lookup maps: id → raw object, used by action callbacks
  private readonly rulesRawById = new Map<number, UserRuleRow>();
  private readonly subCategoryRawById = new Map<number, UserCategoryGroup['subCategories'][number]>();

  rulesColumns: IColumnDataTable<string, string>[] = [
    { name: 'transactionName', value: 'שם עסק (בתנועה)' },
    { name: 'billName',        value: 'חשבון' },
    { name: 'category',        value: 'קטגוריה' },
    { name: 'subCategory',     value: 'תת-קטגוריה' },
    { name: 'amountRange',     value: 'טווח סכום' },
    { name: 'dateRange',       value: 'טווח תאריך' },
    { name: 'comment',         value: 'הערה' },
    { name: 'updatedDate',     value: 'עודכן' },
  ];

  readonly rulesMobileCardConfig: IMobileCardConfig = {
    primaryFields: ['transactionName'],
    highlightedField: 'amountRange',
    dateField: 'updatedDate',
    hiddenFields: [],
    highlightedValueFormat: 'plain',
  };

  rulesRowActions: IGenericTableAction[] = [
    {
      name: 'editRule',
      icon: 'pi pi-pencil',
      title: 'ערוך',
      action: (_, row) => {
        const rule = this.rulesRawById.get(row!['id'] as number);
        if (rule) this.openEditRule(rule);
      },
    },
    {
      name: 'deleteRule',
      icon: 'pi pi-trash',
      title: 'מחק',
      action: (_, row) => {
        const rule = this.rulesRawById.get(row!['id'] as number);
        if (rule) this.confirmDeleteRule(rule);
      },
    },
  ];

  categoriesColumns: IColumnDataTable<string, string>[] = [
    { name: 'categoryName',    value: 'קטגוריה' },
    { name: 'subCategoryName', value: 'תת-קטגוריה' },
    { name: 'badge',           value: 'סוג' },
    { name: 'vatPercent',       value: 'מע"מ %' },
    { name: 'taxPercent',       value: 'מס %' },
    { name: 'reductionPercent', value: 'הפחתה %' },
    { name: 'isEquipment',  value: 'ציוד' },
    { name: 'isRecognized', value: 'מוכרת' },
    { name: 'isExpense',    value: 'הוצאה' },
    { name: 'necessity',    value: 'הכרחיות' },
    // Desktop-hidden column used as the mobile card title via mobileCardConfig.primaryFields.
    { name: 'mobilePrimary', value: 'שם', hide: true },
  ];

  readonly categoriesMobileCardConfig: IMobileCardConfig = {
    primaryFields: ['mobilePrimary'],   // categoryName for category rows, subCategoryName for sub-cat rows
    highlightedField: 'badge',          // "מותאם"/"מובנה" for categories; "" (not shown) for sub-cats
    dateField: 'categoryName',          // parent category — provides context in sub-cat cards
    hiddenFields: ['subCategoryName', 'rowType', 'userCategoryId', 'subCategoryCount'],
    highlightedValueFormat: 'plain',
  };

  readonly categoriesRowClass = (row: IRowDataTable): string =>
    row['rowType'] === 'category' ? 'gt-row--group-header' : '';

  categoriesRowActions: IGenericTableAction[] = [
    {
      name: 'deleteCategory',
      icon: 'pi pi-trash',
      title: 'מחק קטגוריה',
      showWhen: (row) => row['rowType'] === 'category' && !!row['userCategoryId'],
      action: (_, row) => row && this.confirmDeleteCategory(row),
    },
    {
      name: 'editSub',
      icon: 'pi pi-pencil',
      title: 'ערוך',
      showWhen: (row) => row['rowType'] === 'subCategory',
      action: (_, row) => row && this.openEditSub(row),
    },
    {
      name: 'deleteSub',
      icon: 'pi pi-trash',
      title: 'מחק',
      showWhen: (row) => row['rowType'] === 'subCategory',
      action: (_, row) => row && this.confirmDeleteSubCategory(row),
    },
  ];

  // Rule edit modal state
  editRuleVisible = signal(false);
  editRuleSaving = signal(false);
  editRuleOriginal = signal<UserRuleRow | null>(null);
  editRuleForm = signal<{
    category: string;
    subCategory: string;
    vatPercent: number;
    taxPercent: number;
    reductionPercent: number;
    isEquipment: boolean;
    isRecognized: boolean;
    isExpense: boolean;
    minAbsSum: number | null;
    maxAbsSum: number | null;
    commentPattern: string | null;
    commentMatchType: 'equals' | 'contains';
  } | null>(null);
  editRuleCategoryOptions = signal<ISelectItem[]>([]);
  editRuleSubCategoryOptions = signal<ISelectItem[]>([]);

  // Sub-category edit modal state
  editSubVisible = signal(false);
  editSubSaving = signal(false);
  editSubOriginal = signal<UserCategoryGroup['subCategories'][number] | null>(null);
  editSubForm = signal<{
    vatPercent: number;
    taxPercent: number;
    reductionPercent: number;
    isEquipment: boolean;
    isRecognized: boolean;
    isExpense: boolean;
    necessity: string;
  } | null>(null);
  necessityOptions: ISelectItem[] = [
    { name: 'הכרחי', value: 'MANDATORY' },
    { name: 'חשוב', value: 'IMPORTANT' },
    { name: 'רשות', value: 'OPTIONAL' },
  ];

  businessOptions = computed(() =>
    this.businesses()
      .filter(b => !!b.businessNumber)
      .map(b => ({
        label: b.businessName ?? b.businessNumber,
        value: b.businessNumber as string,
      })),
  );

  private readonly requests = new Subject<string | null>();
  private readonly destroyRef = inject(DestroyRef);
  private readonly editorClosed = new Subject<void>();
  private readonly categoryChanged = new Subject<void>();

  constructor() {
    this.loadCashflowPreference();
    this.requests.pipe(
      switchMap(bn => {
        if (!bn) return EMPTY;
        // Publish one complete snapshot. A failure in either list invalidates both.
        return forkJoin({
          rules: this.transactionsService.getUserRules(bn).pipe(take(1)),
          categories: this.expenseDataService.getUserCategoriesGrouped(bn).pipe(take(1)),
        }).pipe(catchError(() => {
          this.errorText.set('טעינת כללי הסיווג והקטגוריות נכשלה.');
          this.loading.set(false);
          return EMPTY;
        }));
      }),
      takeUntilDestroyed(),
    ).subscribe(({ rules, categories }) => {
      this.buildRulesTable(rules ?? []);
      this.buildCategoriesTable(categories ?? []);
      this.loading.set(false);
    });

    effect(() => {
      const options = this.businessOptions();
      untracked(() => {
        if (!options.some(item => item.value === this.selectedBusinessNumber())) {
          this.onBusinessChange(options[0]?.value ?? null);
        }
      });
    });
  }

  onBusinessChange(value: string | null): void {
    if (value === this.selectedBusinessNumber()) return;
    this.selectedBusinessNumber.set(value);
    this.reload();
  }

  reload(): void {
    const bn = this.selectedBusinessNumber();
    this.confirmationService.close();
    this.editorClosed.next();
    this.editRuleVisible.set(false);
    this.editSubVisible.set(false);
    this.editRuleOriginal.set(null);
    this.editSubOriginal.set(null);
    this.editRuleForm.set(null);
    this.editSubForm.set(null);
    this.editRuleCategoryOptions.set([]);
    this.editRuleSubCategoryOptions.set([]);
    this.ruleSubIds.clear();
    this.editRuleSaving.set(false);
    this.editSubSaving.set(false);
    this.buildRulesTable([]);
    this.buildCategoriesTable([]);
    this.errorText.set(null);
    this.loading.set(!!bn);
    this.requests.next(bn);
  }

  formatAmountRange(min: number | null, max: number | null): string {
    if (min == null && max == null) return '—';
    if (min != null && max != null && min === max) return `₪${min}`;
    return `${min != null ? `₪${min}` : '...'} – ${max != null ? `₪${max}` : '...'}`;
  }

  formatDateRange(start: string | null, end: string | null): string {
    if (!start && !end) return '—';
    const s = start ? new Date(start).toLocaleDateString('he-IL') : '...';
    const e = end ? new Date(end).toLocaleDateString('he-IL') : '...';
    return `${s} – ${e}`;
  }

  // -----------------------------
  // Edit rule modal
  // -----------------------------
  openEditRule(rule: UserRuleRow): void {
    const bn = this.selectedBusinessNumber();
    if (!bn || this.rulesRawById.get(rule.id) !== rule) return;
    this.editorClosed.next();
    this.editRuleCategoryOptions.set([]);
    this.editRuleOriginal.set(rule);
    this.editRuleForm.set({
      category: rule.category,
      subCategory: rule.subCategory,
      vatPercent: rule.vatPercent ?? 0,
      taxPercent: rule.taxPercent ?? 0,
      reductionPercent: rule.reductionPercent ?? 0,
      isEquipment: rule.isEquipment ?? false,
      isRecognized: rule.isRecognized ?? false,
      isExpense: rule.isExpense ?? false,
      minAbsSum: rule.minAbsSum != null ? Number(rule.minAbsSum) : null,
      maxAbsSum: rule.maxAbsSum != null ? Number(rule.maxAbsSum) : null,
      commentPattern: rule.commentPattern ?? null,
      commentMatchType: rule.commentMatchType ?? 'equals',
    });
    this.editRuleVisible.set(true);
    this.loadCategoryOptions(bn);
    this.loadSubCategoryOptions(rule.category);
  }

  onEditRuleCategoryChange(category: string): void {
    const form = this.editRuleForm();
    if (!form) return;
    this.editRuleForm.set({ ...form, category, subCategory: '' });
    this.loadSubCategoryOptions(category);
  }

  updateEditRuleField(key: string, value: any): void {
    const form = this.editRuleForm();
    if (!form) return;
    this.editRuleForm.set({ ...form, [key]: value } as typeof form);
  }

  saveEditRule(): void {
    const original = this.editRuleOriginal();
    const form = this.editRuleForm();
    const bn = this.selectedBusinessNumber();
    if (!original || !form || !bn || this.rulesRawById.get(original.id) !== original) return;
    this.editRuleSaving.set(true);
    this.transactionsService.updateUserRule(original.id, bn, { ...form, subCategoryId: this.ruleSubIds.get(form.subCategory) }).pipe(
      takeUntil(this.requests), takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        this.editRuleSaving.set(false);
        this.editRuleVisible.set(false);
        this.messageService.add({ severity: 'success', summary: 'נשמר', detail: 'הכלל עודכן.' });
        this.reload();
      },
      error: (err) => {
        this.editRuleSaving.set(false);
        console.error('[MyCategoriesTab] updateUserRule failed', err);
        this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'עדכון הכלל נכשל' });
      },
    });
  }

  // -----------------------------
  // Edit sub-category modal
  // -----------------------------
  openEditSub(row: IRowDataTable): void {
    const sub = this.subCategoryRawById.get(row['id'] as number);
    if (!sub) return;
    this.editSubOriginal.set(sub);
    this.editSubForm.set({
      vatPercent: Number(sub.vatPercent ?? 0),
      taxPercent: Number(sub.taxPercent ?? 0),
      reductionPercent: Number(sub.reductionPercent ?? 0),
      isEquipment: sub.isEquipment ?? false,
      isRecognized: sub.isRecognized ?? false,
      isExpense: sub.isExpense ?? true,
      necessity: sub.necessity ?? 'IMPORTANT',
    });
    this.editSubVisible.set(true);
  }

  updateEditSubField(key: string, value: any): void {
    const form = this.editSubForm();
    if (!form) return;
    this.editSubForm.set({ ...form, [key]: value } as typeof form);
  }

  saveEditSub(): void {
    const original = this.editSubOriginal();
    const form = this.editSubForm();
    const bn = this.selectedBusinessNumber();
    if (!original || !form || !bn) return;
    this.editSubSaving.set(true);
    this.expenseDataService.updateUserSubCategory(original.id, bn, form).pipe(
      takeUntil(this.requests), takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        this.editSubSaving.set(false);
        this.editSubVisible.set(false);
        this.messageService.add({ severity: 'success', summary: 'נשמר', detail: 'תת-הקטגוריה עודכנה.' });
        this.reload();
      },
      error: (err) => {
        this.editSubSaving.set(false);
        console.error('[MyCategoriesTab] updateUserSubCategory failed', err);
        this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'עדכון תת-הקטגוריה נכשל' });
      },
    });
  }

  private loadCategoryOptions(bn: string): void {
    this.transactionsService.getRuleCategories(bn).pipe(
      takeUntil(this.editorClosed), takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (items) => this.editRuleCategoryOptions.set(items ?? []),
      error: (err) => console.error('[MyCategoriesTab] getCategories failed', err),
    });
  }

  private loadSubCategoryOptions(categoryName: string): void {
    const bn = this.selectedBusinessNumber();
    this.categoryChanged.next();
    this.ruleSubIds.clear();
    this.editRuleSubCategoryOptions.set([]);
    if (!categoryName || !bn) return;
    this.transactionsService.getRuleSubCategories(categoryName, bn).pipe(
      takeUntil(this.categoryChanged), takeUntil(this.editorClosed), takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: items => {
        this.ruleSubIds = new Map((items ?? []).map(s => [s.subCategoryName, s.id]));
        const mapped: ISelectItem[] = (items ?? []).map((s) => ({
          name: s.subCategoryName,
          value: s.subCategoryName,
        }));
        this.editRuleSubCategoryOptions.set(mapped);
      },
      error: (err) => console.error('[MyCategoriesTab] getSubCategory failed', err),
    });
  }

  confirmDeleteRule(rule: UserRuleRow): void {
    this.confirmationService.confirm({
      message: `למחוק את כלל הסיווג עבור "${rule.transactionName}" (${rule.category} / ${rule.subCategory})?`,
      header: 'מחיקת כלל סיווג',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'מחק',
      rejectLabel: 'ביטול',
      accept: () => this.deleteRule(rule),
    });
  }

  confirmDeleteCategory(row: IRowDataTable): void {
    const catId = row['userCategoryId'] as number;
    const catName = row['categoryName'] as string;
    const subCount = row['subCategoryCount'] as number;
    if (!catId) return;
    this.confirmationService.confirm({
      message: `למחוק את הקטגוריה "${catName}" וכל תתי-הקטגוריות שלה (${subCount})?`,
      header: 'מחיקת קטגוריה',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'מחק',
      rejectLabel: 'ביטול',
      accept: () => { if (this.categoriesTableData().includes(row)) this.deleteCategory(catId); },
    });
  }

  confirmDeleteSubCategory(row: IRowDataTable): void {
    const subId = row['id'] as number;
    const subName = row['subCategoryName'] as string;
    this.confirmationService.confirm({
      message: `למחוק את תת-הקטגוריה "${subName}"?`,
      header: 'מחיקת תת-קטגוריה',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'מחק',
      rejectLabel: 'ביטול',
      accept: () => { if (this.categoriesTableData().includes(row)) this.deleteSubCategory(subId); },
    });
  }

  private deleteRule(rule: UserRuleRow): void {
    const bn = this.selectedBusinessNumber();
    if (!bn || this.rulesRawById.get(rule.id) !== rule) return;
    this.transactionsService.deleteUserRule(rule.id, bn).pipe(
      takeUntil(this.requests), takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (res) => {
        this.messageService.add({
          severity: 'success',
          summary: 'נמחק',
          detail: `הכלל נמחק. ${res.unclassifiedCount} תנועות חזרו לסיווג.`,
        });
        this.reload();
      },
      error: (err) => this.handleDeleteError(err, 'מחיקת הכלל נכשלה'),
    });
  }

  private deleteCategory(categoryId: number): void {
    const bn = this.selectedBusinessNumber();
    if (!bn) return;
    this.expenseDataService.deleteUserCategory(categoryId, bn).pipe(
      takeUntil(this.requests), takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        this.messageService.add({ severity: 'success', summary: 'נמחק', detail: 'הקטגוריה נמחקה.' });
        this.reload();
      },
      error: (err) => this.handleDeleteError(err, 'מחיקת הקטגוריה נכשלה'),
    });
  }

  private deleteSubCategory(subId: number): void {
    const bn = this.selectedBusinessNumber();
    if (!bn) return;
    this.expenseDataService.deleteUserSubCategory(subId, bn).pipe(
      takeUntil(this.requests), takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        this.messageService.add({ severity: 'success', summary: 'נמחק', detail: 'תת-הקטגוריה נמחקה.' });
        this.reload();
      },
      error: (err) => this.handleDeleteError(err, 'מחיקת תת-הקטגוריה נכשלה'),
    });
  }

  private handleDeleteError(err: any, fallback: string): void {
    // 409 from the backend means a rule references this category/sub — surface
    // the list of affected rule ids so the user knows what to delete first.
    if (err?.status === 409) {
      const body = err.error ?? {};
      const ids: number[] = body.affectedRuleIds ?? [];
      this.messageService.add({
        severity: 'warn',
        summary: 'לא ניתן למחוק',
        detail: ids.length
          ? `קיימים ${ids.length} כללי סיווג שמשתמשים בקטגוריה. יש למחוק אותם תחילה.`
          : body.message || fallback,
        life: 6000,
      });
      return;
    }
    console.error('[MyCategoriesTab] delete failed', err);
    this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: fallback });
  }

  private buildRulesTable(rules: UserRuleRow[]): void {
    this.rulesRawById.clear();
    this.rulesTableData.set(rules.map(rule => {
      this.rulesRawById.set(rule.id, rule);
      return {
        id: rule.id,
        transactionName: rule.transactionName,
        billName: rule.billName ?? '—',
        category: rule.category,
        subCategory: rule.subCategory,
        amountRange: this.formatAmountRange(rule.minAbsSum, rule.maxAbsSum),
        dateRange: this.formatDateRange(rule.startDate, rule.endDate),
        comment: rule.commentPattern || '—',
        updatedDate: rule.updatedAt,
        createdBySourceLabel: rule.createdBySource==='SYSTEM'?'המערכת':rule.createdBySource==='USER'?'המשתמש':'מקור לא ידוע',
        updatedBySourceLabel: rule.updatedBySource==='SYSTEM'?'המערכת':rule.updatedBySource==='USER'?'המשתמש':'מקור לא ידוע',
      };
    }));
  }

  private buildCategoriesTable(groups: UserCategoryGroup[]): void {
    this.subCategoryRawById.clear();
    const rows: IRowDataTable[] = [];

    for (const group of groups) {
      const userSubs = (group.subCategories ?? []).filter(sc => !sc.isDefault);

      // Skip groups that have no user involvement at all
      if (!group.userCategory && userSubs.length === 0) continue;

      rows.push({
        id: `cat_${group.categoryName}`,
        rowType: 'category',
        categoryName: group.categoryName,
        subCategoryName: '—',
        badge: group.userCategory ? 'מותאם' : 'מובנה',
        userCategoryId: group.userCategory?.id ?? 0,
        subCategoryCount: userSubs.length,
        mobilePrimary: group.categoryName,
        vatPercent: '',
        taxPercent: '',
        reductionPercent: '',
        isEquipment: '',
        isRecognized: '',
        isExpense: '',
        necessity: '',
      });

      for (const sub of userSubs) {
        this.subCategoryRawById.set(sub.id, sub);
        rows.push({
          id: sub.id,
          rowType: 'subCategory',
          categoryName: group.categoryName,
          subCategoryName: sub.subCategoryName,
          badge: '',
          userCategoryId: 0,
          subCategoryCount: 0,
          mobilePrimary: sub.subCategoryName,
          vatPercent: sub.vatPercent,
          taxPercent: sub.taxPercent,
          reductionPercent: sub.reductionPercent,
          isEquipment: sub.isEquipment ? 'כן' : 'לא',
          isRecognized: sub.isRecognized ? 'כן' : 'לא',
          isExpense: sub.isExpense ? 'כן' : 'לא',
          necessity: sub.necessity,
        });
      }
    }

    this.categoriesTableData.set(rows);
  }
}
