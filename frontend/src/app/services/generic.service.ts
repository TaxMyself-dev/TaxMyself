import { computed, Injectable, signal } from '@angular/core';
import { FormGroup } from '@angular/forms';
import { PopoverController } from '@ionic/angular';
import { EMPTY, Observable, of, Subject, catchError, firstValueFrom, from, fromEvent, map, startWith, switchMap, tap } from 'rxjs';
import { Business, BusinessInfo, ISelectItem, IToastData, IUserData, User } from '../shared/interface';
import { PopupMessageComponent } from '../shared/popup-message/popup-message.component';
import { PopupConfirmComponent } from '../shared/popup-confirm/popup-confirm.component';
import { environment } from 'src/environments/environment';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { BusinessStatus, doubleMonthsList, ReportingPeriodType, singleMonthsList } from '../shared/enums';
import { toSignal } from '@angular/core/rxjs-interop';
import { DateService } from './date.service';
import { PeriodDefaults } from '../components/filter-tab/filter-fields-model.component';
import {
  getVatReportBusinessSelectItems,
  getVatReportEligibleBusinesses,
} from '../shared/vat-report-eligibility';
import { IdentitySessionStorageService } from '../shared/auth/identity-session-storage.service';


@Injectable({ providedIn: 'root' })
export class GenericService {

  readonly isLoading = signal(false);
  readonly loaderMessage = signal("אנא המתן...");
  private toastSubject = new Subject<IToastData>();

  toast$ = this.toastSubject.asObservable();

  constructor(
    private popoverController: PopoverController,
    private http: HttpClient,
    private dateService: DateService,
    private identityStorage: IdentitySessionStorageService,
  ) {
    // Restore only this tab's current identity/client context.
    const saved = this.identityStorage.getBusinesses();
    if (saved) {
      this._businesses.set(saved);
    }
  }

  // --- signals (state) ---
  private _businesses = signal<Business[] | null>(null);
  readonly businesses = computed(() => this._businesses() ?? []);

  readonly businessSelectItems = computed<ISelectItem[]>(() =>
    (this._businesses() ?? []).map(b => ({
      name: b.businessName,
      value: b.businessNumber,
    }))
  );

  /** Businesses belonging to the effective user that may file VAT reports. */
  readonly vatReportEligibleBusinesses = computed(() =>
    getVatReportEligibleBusinesses(this._businesses() ?? [])
  );

  /** VAT-only selector options; exempt/non-reporting businesses never enter it. */
  readonly vatReportBusinessSelectItems = computed<ISelectItem[]>(() =>
    getVatReportBusinessSelectItems(this._businesses() ?? [])
  );

  private _bills = signal<[] | null>(null);
  readonly bills = computed(() => this._bills() ?? []);
  readonly isLoadingBills = signal(false);

  private readonly viewportWidthSignal = typeof window !== 'undefined'
    ? toSignal(
      fromEvent(window, 'resize').pipe(
        startWith(null),
        map(() => window.innerWidth)
      ),
      { initialValue: window.innerWidth }
    )
    : signal(1024);

  private readonly isMobileSignal = computed(() => this.viewportWidthSignal() <= 768);

  isMobile(): boolean {
    return this.isMobileSignal();
  }

  /**
   * True when running as an installed PWA (standalone/fullscreen display mode)
   * rather than inside a browser tab. Opening a new window from there drops the
   * user out of the app shell, so such flows need an in-app alternative.
   */
  isStandalonePwa(): boolean {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)').matches
      || (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  }

  mapLabelToName(
    options: ISelectItem[]
  ): Array<{ value: string | number | boolean | Date; label: string | number }> {
    return options.map(o => ({
      value: o.value,
      label: o.name
    }));
  }


  async loadBusinessesFromServer(): Promise<void> {
    // Skip if no user is logged in — avoids unauthenticated request during Firebase init
    if (!this.identityStorage.getUserData()) return;

    try {
      // This URL is identical for every caller (accountant's own dashboard,
      // client impersonation, ...) — explicitly defeat any browser/intermediate
      // caching so a switch between identities never serves a stale response.
      const res = await firstValueFrom(
        this.http.get<Business[]>(`${environment.apiUrl}business/get-businesses`, {
          headers: new HttpHeaders({ 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }),
        })
      );

      this.saveBusinesses(res ?? []);

    } catch (err) {
      console.error("❌ loadBusinesses failed", err);
    }
  }


  /** Save to both the signal and this tab's identity-scoped cache. */
  updateBusinessLogoCache(id: number | undefined, logoPath: string | null): void {
    if (id == null) return;
    this.saveBusinesses(this.businesses().map(business => business.id === id ? { ...business, logoPath } : business));
  }

  private saveBusinesses(data: Business[]) {
    this._businesses.set(data);
    this.identityStorage.setBusinesses(data);
  }

  /**
   * Drop the identity-scoped business cache immediately when entering or
   * leaving delegated-client mode. Without this, the next page can render
   * once with the previous identity's businesses before the fresh HTTP
   * request completes and consequently query that business's documents.
   */
  clearBusinesses(): void {
    this._businesses.set(null);
    this.identityStorage.clearBusinesses();
  }

  /** עדכון אחוז מקדמות מס לעסק */
  async updateBusinessAdvanceTaxPercent(businessNumber: string, advanceTaxPercent: number): Promise<void> {
    await this.updateBusiness({ businessNumber, advanceTaxPercent });
  }

  /** עדכון פרטי עסק (תמיכה בעדכון לפי id לעסק חדש או לפי businessNumber) */
  async updateBusiness(payload: {
    id?: number;
    proprietorRole?: string;
    businessNumber?: string;
    advanceTaxPercent?: number;
    businessName?: string;
    businessAddress?: string;
    businessPhone?: string;
    businessEmail?: string;
    businessType?: string;
    businessField?: string;
    vatReportingType?: string;
    taxReportingType?: string;
    nationalInsRequired?: boolean;
    transferDetails?: Business['transferDetails'];
  }): Promise<Business> {
    const business = await firstValueFrom(
      this.http.patch<Business>(`${environment.apiUrl}business/update`, payload)
    );
    this.saveBusinesses((this.businesses() ?? []).map(item => item.id === business.id ? business : item));
    await this.loadBusinessesFromServer();
    return business;
  }

  /** יצירת עסק חדש למשתמש המחובר (עם פרטים אופציונליים מהמודל) */
  async createBusiness(payload?: {
    proprietorRole: string;
    businessName?: string;
    businessNumber?: string;
    businessAddress?: string;
    businessPhone?: string;
    businessEmail?: string;
    businessType?: string;
    vatReportingType?: string;
    advanceTaxPercent?: number;
  }): Promise<Business> {
    const business = await firstValueFrom(
      this.http.post<Business>(`${environment.apiUrl}business/create`, payload ?? {})
    );
    await this.loadBusinessesFromServer();
    return business;
  }

  /** מחיקת עסק לפי id */
  async deleteBusiness(id: number): Promise<void> {
    await firstValueFrom(
      this.http.delete(`${environment.apiUrl}business/${id}`)
    );
    await this.loadBusinessesFromServer();
  }

  getBusinessData(user: IUserData): {
    mode: BusinessStatus; uiList: { name: string; value: string }[]; fullList: BusinessInfo[]; showSelector: boolean;
  } {

    const fullList: BusinessInfo[] = [];

    if (user.businessStatus === 'MULTI_BUSINESS') {
      fullList.push({
        name: user.businessName,
        value: user.businessNumber,
        address: user.businessAddress,
        type: user.businessType,
        phone: user.phone,
        email: user.email
      });

      fullList.push({
        name: user.spouseBusinessName,
        value: user.spouseBusinessNumber,
        address: user.spouseBusinessAddress,
        type: user.spouseBusinessType,
        phone: user.spousePhone,
        email: user.spouseEmail
      });

      return {
        mode: BusinessStatus.MULTI_BUSINESS,
        uiList: fullList.map(b => ({ name: b.name, value: b.value })),
        fullList,
        showSelector: true
      };
    }

    fullList.push({
      name: user.businessName,
      value: user.businessNumber,
      address: user.businessAddress,
      type: user.businessType,
      phone: user.phone,
      email: user.email
    });

    return {
      mode: BusinessStatus.SINGLE_BUSINESS,
      uiList: fullList.map(b => ({ name: b.name, value: b.value })),
      fullList,
      showSelector: false
    };
  }


  showToast(message: string, type: 'success' | 'error', duration: number = 3000, color: string = 'primary', position: 'top' | 'middle' | 'bottom' = 'bottom') {
    const toastData: IToastData = {
      message,
      duration: type === 'error' ? -1 : duration,
      color,
      position,
      type
    }
    this.toastSubject.next(toastData);
  }

  getLoader(): Observable<any> {
    this.isLoading.set(true);
    return of(null);
  }

  updateLoaderMessage(message: string): void {
    this.loaderMessage.set(message);
  }

  dismissLoader(): void {
    this.isLoading.set(false);
    this.loaderMessage.set("אנא המתן...");
  }

  addComma(number: number | string): string {
    if (typeof number !== 'number') {
      const tempNum = Number(number);
      return tempNum.toLocaleString();
      //throw new Error('Input must be a number');
    }
    return number.toLocaleString();
  }


  convertStringToNumber(value: string): number {
    if (!value) return NaN; // Handle empty or invalid input
    // Remove commas and convert to number
    return Number(value.replace(/,/g, ''));
  }


  columnsOrderByFunc(a, b, columns: string[]): number {

    const indexA = columns.indexOf(a.key);
    const indexB = columns.indexOf(b.key);

    if (indexA === -1 && indexB !== -1) {
      return 1; // objA is not in the order list, move it to the end
    } else if (indexA !== -1 && indexB === -1) {
      return -1; // objB is not in the order list, move it to the end
    } else if (indexA === -1 && indexB === -1) {
      return 0; // both keys are not in the order list, leave them as is
    }

    if (indexA < indexB) {
      return -1;
    } else if (indexA > indexB) {
      return 1;
    } else {
      return 0;
    }
  }

  openPopupMessage(message: string): void {
    from(this.popoverController.create({
      component: PopupMessageComponent,
      componentProps: {
        message,
      },
      // cssClass: 
    }))
      .pipe(
        catchError((err) => {
          console.log("open Popover message failed in create ", err);
          return EMPTY;
        }),
        switchMap((popover) => {
          const popoverElement = popover as HTMLIonPopoverElement;
          return from(popoverElement.present()).pipe(
            switchMap(() => from(popoverElement.onDidDismiss()))
          )
        }),
        catchError((err) => {
          console.log("open Popover message failed in present ", err);
          return EMPTY;
        })
      )
      .subscribe()
  }

  openPopupConfirm(message: string, buttonTextConfirm: string, buttonTextCancel: string): Observable<any> {
    return from(this.popoverController.create({
      component: PopupConfirmComponent,
      componentProps: {
        message: message,
        buttonTextConfirm: buttonTextConfirm,
        buttonTextCancel: buttonTextCancel,
      },
      cssClass: 'vatReport-modal'
    }))
      .pipe(
        catchError((err) => {
          alert("open Popup Confirm error");
          return EMPTY;
        }),
        switchMap((popover) => from(popover.present())
          .pipe(
            catchError((err) => {
              alert("open Popup Confirm switchMap error");
              console.log(err);
              return EMPTY;
            }),
            switchMap(() => from(popover.onWillDismiss())
              .pipe(
                catchError((err) => {
                  console.log("err in closePopup Confirm: ", err);
                  return EMPTY;
                })
              ))
          )))
  }


  getDefaultMonthValue(
    currentMonth: number,
    periodMode: ReportingPeriodType
  ): string {
    if (periodMode === ReportingPeriodType.MONTHLY) {
      return currentMonth.toString();
    }

    // for BIMONTHLY mode
    const biMonthlyPairs = [1, 3, 5, 7, 9, 11];
    for (const start of biMonthlyPairs) {
      if (currentMonth === start || currentMonth === start + 1) {
        return start.toString(); // must be string because of optionValue="value"
      }
    }

    return '11'; // fallback for Nov–Dec
  }

  // --- פילטר דוחות והנהלת חשבונות (מספר עסק + תאריכים) ---

  /**
   * מחזיר מספר עסק לשימוש בבקשות API.
   * כשהשדה "בחר עסק" מוסתר (עסק יחיד) – משתמש ב-userData או בעסק הראשון.
   * @param userData – יש להעביר מ-AuthService.getUserDataFromLocalStorage() (נדרש כדי למנוע תלות מעגלית)
   */
  getEffectiveBusinessNumber(form: FormGroup | null, formBusinessNumber?: string, userData?: IUserData | null): string {
    const fromForm = formBusinessNumber ?? form?.get('businessNumber')?.value;
    if (fromForm) return fromForm;

    if (userData?.businessStatus === BusinessStatus.SINGLE_BUSINESS && userData?.businessNumber) {
      return userData.businessNumber;
    }

    const businesses = this.businesses();
    return businesses[0]?.businessNumber ?? '';
  }

  /**
   * קורא מהטופס את ערכי התקופה ומחזיר startDate, endDate.
   * תומך: חודשי, דו-חודשי, שנתי, טווח תאריכים.
   */
  getPeriodDatesFromForm(form: FormGroup): { startDate: string; endDate: string } {
    const periodMode = form.get('periodMode')?.value;
    const year = Number(form.get('year')?.value) || new Date().getFullYear();
    const month = Number(form.get('month')?.value);
    const localStartDate = form.get('startDate')?.value ?? '';
    const localEndDate = form.get('endDate')?.value ?? '';

    return this.dateService.getStartAndEndDates(
      periodMode,
      year,
      month,
      localStartDate,
      localEndDate
    );
  }

  /**
   * ברירת מחדל אחידה לתקופה: חודש נוכחי, דו-חודשי עם ינואר-פברואר כברירת מחדל.
   * לשימוש ב-filterConfig.periodDefaults בכל עמודי הדוחות והנהלת חשבונות.
   */
  getDefaultPeriodConfig(overrides?: Partial<PeriodDefaults>): PeriodDefaults {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    const defaults: PeriodDefaults = {
      periodMode: ReportingPeriodType.MONTHLY,
      year: currentYear,
      month: String(currentMonth),
      bimonthlyDefaultMonth: '1',
    };
    return overrides ? { ...defaults, ...overrides } : defaults;
  }
}
