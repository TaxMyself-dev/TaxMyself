import { Injectable, OnInit, signal } from '@angular/core';
import { BehaviorSubject, EMPTY, Observable, Subject, catchError, finalize, map, tap } from 'rxjs';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { environment } from 'src/environments/environment';
import { IClassifyTrans, IClassifyTransMinimal, IRowDataTable, ISelectItem, ISubCategory, ITransactionData } from 'src/app/shared/interface';
import { ca } from 'date-fns/locale';
import { paymentIdentifierType } from 'src/app/shared/enums';

export interface CashflowPreferences {
  excludeDirectCardBankTransactionsFromCashflow: boolean;
  hasDirectCard: boolean;
  directCardNoticeDismissed: boolean;
  lastLoginAt: string | null;
}


// Appends each value as a repeated query param so values containing ',' survive
// transit. The literal 'null' is sent when the list is empty so the backend's
// parseListParam treats it as "no filter".
function appendList(params: HttpParams, key: string, values: string[] | null | undefined): HttpParams {
  if (!values?.length) return params.set(key, 'null');
  return values.reduce((acc, v) => acc.append(key, v), params);
}


@Injectable({
  providedIn: 'root'
})
export class TransactionsService implements OnInit {
  private readonly quickClassificationChanges = new Subject<string>();
  readonly quickClassificationChanges$ = this.quickClassificationChanges.asObservable();
  notifyQuickClassificationChanged(identity: string) { this.quickClassificationChanges.next(identity); }

  private readonly classificationChanges = new Subject<string>();
  readonly classificationsChanged$ = this.classificationChanges.asObservable();
  notifyClassificationChanged(owner: string) { this.classificationChanges.next(owner); }
  private readonly cashflowPreferenceChanges = new Subject<void>();
  readonly cashflowPreferencesChanged$ = this.cashflowPreferenceChanges.asObservable();

  getCashflowPreferences(): Observable<CashflowPreferences> {
    return this.http.get<CashflowPreferences>(`${environment.apiUrl}transactions/cashflow-preferences`);
  }

  setCashflowPreferences(value: boolean): Observable<CashflowPreferences> {
    return this.http.patch<CashflowPreferences>(`${environment.apiUrl}transactions/cashflow-preferences`, { excludeDirectCardBankTransactionsFromCashflow: value })
      .pipe(tap(() => this.cashflowPreferenceChanges.next()));
  }

  dismissDirectCardNotice(): Observable<{ dismissed: boolean }> {
    return this.http.patch<{ dismissed: boolean }>(`${environment.apiUrl}transactions/direct-card-notice`, { dismissed: true });
  }

  accountsList = signal<ISelectItem[]>([]);
  filterData = signal<any>(null);
  readonly billBusinessNumberMap = signal<Map<string, string>>(new Map());
  private readonly accountsLoading = signal(false);
  private readonly accountsLoaded = signal(false);
  readonly isAccountsLoading = this.accountsLoading.asReadonly();

  businessList: [{ businessName: string, businessNumber: string }];
  categories = signal<ISelectItem[]>([]);
  /** Bump when categories/subcategories were added so dropdowns can refresh (e.g. classify-tran subcategory list). */
  categoryListRefreshTrigger = signal(0);

  constructor(private http: HttpClient) {
  };
  

  ngOnInit(): void {
    if (this.accountsList().length === 0) {
      this.getAllBills();
    }
  }

  ensureAccountsLoaded(): void {
    if (this.accountsLoaded() || this.accountsLoading()) {
      return;
    }
  
    this.accountsLoading.set(true);
  
    this.getAllBills();
  }

  getTransToConfirm(startDate: string, endDate: string, businessNumber: string): Observable<IRowDataTable[]> {
    const url = `${environment.apiUrl}transactions/get-transaction-to-confirm-and-add-to-expenses`;
    const params = new HttpParams()
      .set('startDate', startDate)
      .set('endDate', endDate)
      .set('businessNumber', businessNumber);

    return this.http.get<IRowDataTable[]>(url, { params: params });
  }

  restoreRejectedTransaction(businessNumber: string, transactionId: number): Observable<{ ok: true }> {
    return this.http.post<{ ok: true }>(`${environment.apiUrl}reports/me/review/restore-tx`, { businessNumber, transactionId });
  }


  getTransToClassify(
    startDate?: string,
    endDate?: string,
    businessNumber?: string
  ): Observable<IRowDataTable[]> {

    const url = `${environment.apiUrl}transactions/get-trans-to-classify`;

    let params = new HttpParams();
    if (startDate) { params = params.set('startDate', startDate); }
    if (endDate) { params = params.set('endDate', endDate); }
    if (businessNumber) { params = params.set('businessNumber', businessNumber); }

    return this.http.get<IRowDataTable[]>(url, { params });
  }


  getIncomeTransactionsData(startDate: string, endDate: string, billId: string[], categories: string[], sources: string[], includeExcluded = false): Observable<ITransactionData[]> {
    const url = `${environment.apiUrl}transactions/get-incomes`;
    let param = new HttpParams()
      .set('startDate', startDate)
      .set('endDate', endDate);
    param = appendList(param, 'billId', billId);
    param = appendList(param, 'categories', categories);
    param = appendList(param, 'sources', sources);
    param = param.set('includeExcluded', String(includeExcluded));
    return this.http.get<ITransactionData[]>(url, { params: param })
  }


  getExpenseTransactionsData(startDate: string, endDate: string, billId: string[], categories: string[], sources: string[], includeExcluded = false): Observable<ITransactionData[]> {
    console.log("billId: ", billId);

    const url = `${environment.apiUrl}transactions/get-expenses`;
    let param = new HttpParams()
      .set('startDate', startDate)
      .set('endDate', endDate);
    param = appendList(param, 'billId', billId);
    param = appendList(param, 'categories', categories);
    param = appendList(param, 'sources', sources);
    param = param.set('includeExcluded', String(includeExcluded));
    return this.http.get<ITransactionData[]>(url, { params: param })
  }

  getAllBills(): void {
    const url = `${environment.apiUrl}transactions/get-bills`;

    this.http.get<any[]>(url)
      .pipe(
        catchError((err) => {
          console.error('[TransactionsService] Failed to load accounts', err);
          // Never represent an HTTP error as a selectable account. Keeping
          // the collection empty lets account selectors render their proper
          // empty state and leaves ensureAccountsLoaded free to retry later.
          this.accountsList.set([]);
          this.billBusinessNumberMap.set(new Map());
          return EMPTY;
        }),
        tap((data: any[]) => {
          const map = new Map<string, string>();
          data.forEach(bill => {
            if (bill.id != null && bill.businessNumber != null) {
              map.set(String(bill.id), String(bill.businessNumber));
            }
          });
          this.billBusinessNumberMap.set(map);
        }),
        map((data) => {
          return data.map((bill) => {
            const { userId, ...bills } = bill;
            return this.renameFields(bills);
          });
        }),
        finalize(() => {
          this.accountsLoading.set(false);
        })
      )
      .subscribe((bills) => {
        this.updateAccountList(bills);
        this.accountsLoaded.set(true);
      });
  }

  getAllSources(): Observable<string[]> {
    const url = `${environment.apiUrl}transactions/get-sources`;
    return this.http.get<any[]>(url)
  }

  /** isDirect: true = Direct/Debit card — transactions arrive via the bank feed, no card-feed pull. */
  getSourcesWithTypes(): Observable<{ sourceRecordId: number; connectionRole: 'primary' | 'spouse'; sourceName: string; sourceType: paymentIdentifierType; billName: string | null; hasConsent: boolean; isDirect: boolean | null }[]> {
    const url = `${environment.apiUrl}transactions/get-sources-with-types`;
    console.log('[TransactionsService] get-sources-with-types — בקשה:', { method: 'GET', url });
    return this.http.get<any[]>(url).pipe(
      tap((body) => {
        console.log('[TransactionsService] get-sources-with-types — גוף תגובה גולמי:', body);
      }),
      map((rows) => rows ?? []),
      catchError((err) => {
        console.error('[TransactionsService] get-sources-with-types — שגיאה:', err);
        return EMPTY;
      }),
    );
  }

  deleteSource(sourceRecordId: number): Observable<{ deleted: true }> {
    return this.http.delete<{ deleted: true }>(`${environment.apiUrl}transactions/sources/${sourceRecordId}`);
  }

  getSourcesByBillId(billId: number): Observable<string[]> {
    const url = `${environment.apiUrl}transactions/get-sources-by-bill/${billId}`;
    return this.http.get<any[]>(url)
  }

  updateAccountList(newData: any): void {
    this.accountsList.set([...newData]);
  }

  renameFields(obj: any): any {
    return {
      value: obj.id,
      name: obj.billName,
    };
  }

  addSource(billId: number, source: string, type: string, sourceRecordId?: number): Observable<any> {
    const url = `${environment.apiUrl}transactions/${billId}/sources`;
    return this.http.post<any[]>(url, { sourceName: source, sourceType: type, sourceRecordId });
  }

  addBill(billName: string, businessNumber: string): Observable<any> {
    const url = `${environment.apiUrl}transactions/add-bill`;
    return this.http.post<any[]>(url, { billName, businessNumber });
  }

  addClassifiction(formData: IClassifyTrans | IClassifyTransMinimal, date?: any): Observable<any> {
    console.log("form data of classify trans: ", formData);
    const url = `${environment.apiUrl}transactions/classify-trans`;
    return this.http.post<any>(url, formData, {
      headers: formData.businessNumber ? { businessnumber: String(formData.businessNumber) } : undefined,
    });
  }

  addCategory(formData: any, businessNumber?: string): Observable<any> {
    console.log("in add category");
    console.log("🚀 ~ addCategory ~ formData:", formData)
    const url = `${environment.apiUrl}expenses/add-user-category`;
    return this.http.post<any>(url, formData, {
      headers: businessNumber ? new HttpHeaders({ businessnumber: businessNumber }) : undefined,
    });
  }

  addSubCategory(formData: any, businessNumber: string): Observable<any> {
    console.log("in add sub category");
    console.log("🚀 ~ addSubCategory ~ formData:", formData)
    const url = `${environment.apiUrl}expenses/add-user-sub-categories`;
    return this.http.post<any>(url, formData, {
      headers: { businessnumber: businessNumber },
    });
  }

  getClassificationCategories(businessNumber: string, isExpense: boolean): Observable<ISelectItem[]> {
    return this.http.get<{ categoryName: string }[]>(environment.apiUrl + 'expenses/get-categories', {
      headers: { businessnumber: businessNumber }, params: { isExpense },
    }).pipe(map(rows => rows.map(({ categoryName }) => ({ name: categoryName, value: categoryName }))));
  }

  getClassificationSubCategories(businessNumber: string, categoryName: string, isExpense: boolean) {
    return this.http.get<ISubCategory[]>(environment.apiUrl + 'expenses/get-sub-categories', {
      headers: { businessnumber: businessNumber }, params: { businessNumber, categoryName, isExpense },
    });
  }

  updateRow(formData: any): Observable<any> {
    console.log("in update row service");
    const url = `${environment.apiUrl}transactions/update-trans`;
    return this.http.patch<any>(url, formData)
  }

  removeMinus(sum: string): string {
    const withoutSign = sum.replace('-', '');
    const withoutDecimal = withoutSign.split('.')[0];
    return withoutDecimal
  }

  getCategories(isDefault?: boolean, isExpense: boolean = true): Observable<ISelectItem[]> {
    const url = `${environment.apiUrl}expenses/get-categories`;
    const param = new HttpParams()
      .set('isDefault', isDefault)
      .set('isExpense', isExpense)
    return this.http.get<ISelectItem[]>(url, { params: param })
      .pipe(
        catchError((err) => {
          console.log("error in get category", err);
          return EMPTY;
        }),
        map((res) => {
          return res.map((item: any) => ({
            name: item.categoryName,
            value: item.categoryName
          })
          )
        }),
        tap((res: ISelectItem[]) => {
          console.log("category", res);
          this.categories.set(res);
          this.categoryListRefreshTrigger.update((v) => v + 1);
          console.log("categories", this.categories());
        })
      )
  }


  addTransToExpense(IDs: IRowDataTable[]): Observable<string> {
    const url = `${environment.apiUrl}transactions/save-trans-to-expenses`;
    return this.http.post<string>(url, IDs)
  }

  // Settings selects a business independently of the active cashflow account.
  // Do not overwrite the shared transaction category cache from the rule editor.
  getRuleCategories(businessNumber: string): Observable<ISelectItem[]> {
    return this.http.get<{ categoryName: string }[]>(`${environment.apiUrl}expenses/get-categories`, {
      headers: { businessnumber: businessNumber }, params: { isExpense: true },
    }).pipe(map(rows => rows.map(({ categoryName }) => ({ name: categoryName, value: categoryName }))));
  }

  getRuleSubCategories(categoryName: string, businessNumber: string) {
    return this.http.get<{ id: number; subCategoryName: string }[]>(`${environment.apiUrl}expenses/get-sub-categories`, {
      headers: { businessnumber: businessNumber }, params: { categoryName, isExpense: true, businessNumber },
    });
  }

  getUserRules(businessNumber: string): Observable<any[]> {
    const url = `${environment.apiUrl}transactions/rules`;
    const params = new HttpParams().set('businessNumber', businessNumber);
    return this.http.get<any[]>(url, { params });
  }

  deleteUserRule(id: number, businessNumber: string): Observable<{ deleted: true; unclassifiedCount: number }> {
    const url = `${environment.apiUrl}transactions/rules/${id}`;
    return this.http.delete<{ deleted: true; unclassifiedCount: number }>(url, { params: { businessNumber } });
  }

  updateUserRule(id: number, businessNumber: string, dto: any): Observable<any> {
    const url = `${environment.apiUrl}transactions/rules/${id}`;
    return this.http.patch<any>(url, dto, { params: { businessNumber } });
  }

  quickClassify(externalTransactionId: string, businessNumber?: string, category?: string, subCategory?: string) {
    return this.http.post<{ undoToken: string }>(environment.apiUrl + 'transactions/quick-classify', {
      externalTransactionId, businessNumber, confirmed: true, confirmOverride: !!category,
      expectedCategory: category, expectedSubCategory: subCategory,
    }, { headers: businessNumber ? { businessnumber: businessNumber } : undefined });
  }

  undoQuickClassification(undoToken: string, businessNumber?: string) {
    return this.http.post(environment.apiUrl + 'transactions/quick-classify/undo', { undoToken },
      { headers: businessNumber ? { businessnumber: businessNumber } : undefined });
  }
}
