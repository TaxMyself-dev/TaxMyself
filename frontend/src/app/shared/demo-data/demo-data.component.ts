import { CommonModule } from '@angular/common';
import { FormControl, FormGroup } from '@angular/forms';
import { Component, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { catchError, EMPTY, finalize } from 'rxjs';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { InputSelectComponent } from 'src/app/components/input-select/input-select.component';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';
import { openOnboardingDemoTab } from '../auth/onboarding-demo-login';
import { AuthService } from 'src/app/services/auth.service';
import { ClientPanelService } from 'src/app/services/clients-panel.service';
import {
  AdminPanelService,
  BillingQaScenarioState,
  DemoBillingQaScenarioResult,
  DemoProfileListItem,
  DemoResetResult,
  DemoScenarioResult,
  DemoSeedResult,
  DemoSubUser,
} from 'src/app/services/admin-panel.service';

@Component({
  selector: 'app-demo-data',
  templateUrl: './demo-data.component.html',
  styleUrls: ['./demo-data.component.scss'],
  standalone: true,
  imports: [CommonModule, ButtonComponent, InputSelectComponent],
})
export class DemoDataComponent implements OnInit {
  private readonly adminPanelService = inject(AdminPanelService);
  private readonly messageService = inject(MessageService);
  private readonly clientPanelService = inject(ClientPanelService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  readonly buttonSize = ButtonSize;
  readonly buttonColor = ButtonColor;

  readonly profiles = signal<DemoProfileListItem[]>([]);
  readonly loading = signal<boolean>(false);
  /** id of the profile currently mid-request, if any. */
  readonly busyProfileId = signal<string | null>(null);
  readonly checkoutForm = new FormGroup({
    catalog: new FormControl<'PUBLIC' | 'REFERRAL'>('PUBLIC', { nonNullable: true }),
    outcome: new FormControl<'SUCCESS' | 'DECLINE' | 'ABANDON'>('SUCCESS', { nonNullable: true }),
  });
  readonly catalogOptions = [{ value: 'PUBLIC', name: 'לקוח רגיל' }, { value: 'REFERRAL', name: 'לקוח רו״ח' }];
  readonly outcomeOptions = [
    { value: 'SUCCESS', name: 'תשלום מוצלח' },
    { value: 'DECLINE', name: 'תשלום שנדחה' },
    { value: 'ABANDON', name: 'נטישת תשלום' },
  ];
  readonly preparedCheckout = signal<DemoBillingQaScenarioResult | null>(null);

  prepareCheckout(profile: DemoProfileListItem): void {
    if (profile.cardcomQaUnavailableReason !== null) return;
    const { catalog, outcome } = this.checkoutForm.getRawValue();
    this.onApplyBillingScenario(profile, `${catalog}_TRIAL_${outcome}`);
  }

  ngOnInit(): void {
    this.refresh();
  }

  refresh(): void {
    this.loading.set(true);
    this.adminPanelService
      .listDemoProfiles()
      .pipe(
        finalize(() => this.loading.set(false)),
        catchError((err) => {
          this.toastError(err, 'טעינת הפרופילים נכשלה');
          return EMPTY;
        }),
      )
      .subscribe((rows) => this.profiles.set(rows));
  }

  isBusy(id: string): boolean {
    return this.busyProfileId() === id;
  }

  // ---------- Set ----------

  onSeed(profile: DemoProfileListItem): void {
    if (this.busyProfileId()) return;
    this.busyProfileId.set(profile.id);
    this.adminPanelService
      .seedDemoProfile(profile.id)
      .pipe(
        finalize(() => this.busyProfileId.set(null)),
        catchError((err) => {
          this.toastError(err, 'יצירת המשתמש נכשלה');
          return EMPTY;
        }),
      )
      .subscribe((result) => this.onSeedSuccess(profile, result));
  }

  // ---------- Reset ----------

  onReset(profile: DemoProfileListItem): void {
    if (this.busyProfileId()) return;
    // Native confirm — simple, reliable, no DI scoping concerns with PrimeNG.
    const ok = profile.onboardingOwnerLogin
      ? window.confirm('לאפס את ההתקדמות ואת החיבורים המדומים? המשתמש יישמר.')
      : window.confirm(
      `האם למחוק את המשתמש "${profile.label}" יחד עם כל הנתונים שלו?\n` +
        'הפעולה לא ניתנת לביטול.',
    );
    if (!ok) return;

    this.busyProfileId.set(profile.id);
    this.adminPanelService
      .resetDemoProfile(profile.id)
      .pipe(
        finalize(() => this.busyProfileId.set(null)),
        catchError((err) => {
          this.toastError(err, 'איפוס המשתמש נכשל');
          return EMPTY;
        }),
      )
      .subscribe((result) => this.onResetSuccess(profile, result));
  }

  // ---------- Direct-card scenario (only for profiles that declare it) ----------
  //
  // Two admin-only actions that flip the demo user between the pre- and
  // post-Direct-card-fix states. Both REBUILD the demo user's transaction
  // cache, hence the confirm on each. Rendered only when the backend reports
  // `supportsDirectCardScenario`.

  onSeedLegacyDuplicates(profile: DemoProfileListItem): void {
    if (this.busyProfileId()) return;
    const ok = window.confirm(
      `להעביר את "${profile.label}" למצב הישן עם כפילויות?\n` +
        'הכרטיס יסומן ככרטיס אשראי רגיל (לא דיירקט), ומטמון התנועות של המשתמש ייבנה מחדש ' +
        'עם תנועות משני הפידים — כך שכל רכישה בתרחיש תופיע פעמיים.\n' +
        'סיווגים קיימים של המשתמש יימחקו.',
    );
    if (!ok) return;

    this.busyProfileId.set(profile.id);
    this.adminPanelService
      .seedDemoLegacyDuplicates(profile.id)
      .pipe(
        finalize(() => this.busyProfileId.set(null)),
        catchError((err) => {
          this.toastError(err, 'יצירת המצב הישן נכשלה');
          return EMPTY;
        }),
      )
      .subscribe((result) => this.onScenarioSuccess(result));
  }

  onApplyDirectCardFix(profile: DemoProfileListItem): void {
    if (this.busyProfileId()) return;
    const ok = window.confirm(
      `להפעיל את תיקון כרטיס הדיירקט עבור "${profile.label}"?\n` +
        'פירוט העסקאות יופיע בכרטיס הדיירקט וחיובי הבנק המקבילים יסווגו ויוחרגו מהתזרים — ' +
        'הכפילויות ייעלמו.\n' +
        'סיווגים קיימים של המשתמש יימחקו.',
    );
    if (!ok) return;

    this.busyProfileId.set(profile.id);
    this.adminPanelService
      .applyDemoDirectCardFix(profile.id)
      .pipe(
        finalize(() => this.busyProfileId.set(null)),
        catchError((err) => {
          this.toastError(err, 'הפעלת התיקון נכשלה');
          return EMPTY;
        }),
      )
      .subscribe((result) => this.onScenarioSuccess(result));
  }

  private onScenarioSuccess(result: DemoScenarioResult): void {
    this.refresh();
    const isLegacy = result.state === 'legacy-duplicates';
    this.messageService.add({
      severity: 'success',
      summary: isLegacy ? 'מצב ישן עם כפילויות' : 'תיקון כרטיס דיירקט הופעל',
      detail:
        `${result.bankRows} תנועות בנק, ${result.cardRows} תנועות כרטיס` +
        (isLegacy ? '' : ' (הכפילויות הוסרו)') +
        (result.seededUser ? ' • המשתמש נוצר כעת' : ''),
      life: 8000,
      key: 'br',
    });
  }

  onApplyBillingScenario(
    profile: DemoProfileListItem,
    state: BillingQaScenarioState,
  ): void {
    if (this.busyProfileId()) return;
    const labels: Record<BillingQaScenarioState, string> = {
      RESET_TRIAL: 'ניסיון פעיל ל־14 יום',
      PUBLIC_TRIAL_SUCCESS: 'ניסיון ציבורי לתשלום מוצלח',
      PUBLIC_TRIAL_DECLINE: 'ניסיון ציבורי לתשלום שנדחה',
      PUBLIC_TRIAL_ABANDON: 'ניסיון ציבורי לנטישת תשלום',
      REFERRAL_TRIAL_SUCCESS: 'ניסיון רו״ח לתשלום מוצלח',
      REFERRAL_TRIAL_DECLINE: 'ניסיון רו״ח לתשלום שנדחה',
      REFERRAL_TRIAL_ABANDON: 'ניסיון רו״ח לנטישת תשלום',
      ACTIVE_OVERDUE: 'פעיל שמועד החיוב שלו עבר',
      PAST_DUE: 'חוב בפיגור',
      DECLINED: 'חיוב שנדחה עם סיבת כישלון',
    };
    const ok = window.confirm(state === 'RESET_TRIAL'
      ? 'לחזור לניסיון פעיל ל־14 יום? סגרו קודם עמודי תשלום ישנים ב־CardCom. נתוני החיוב המקומיים של הדמו יאופסו.'
      : `להעביר את "${profile.label}" למצב "${labels[state]}"?\n` +
        'הפעולה מחליפה רק נתוני דמו מקומיים ואינה פונה לקארדקום.');
    if (!ok) return;

    this.busyProfileId.set(profile.id);
    this.adminPanelService
      .applyDemoBillingScenario(profile.id, state)
      .pipe(
        finalize(() => this.busyProfileId.set(null)),
        catchError((err) => {
          this.toastError(err, 'החלפת תרחיש החיוב נכשלה');
          return EMPTY;
        }),
      )
      .subscribe((result) => this.onBillingScenarioSuccess(result));
  }

  private onBillingScenarioSuccess(result: DemoBillingQaScenarioResult): void {
    this.preparedCheckout.set(result.checkoutPlan ? result : null);
    this.refresh();
    this.messageService.add({
      severity: 'success',
      summary: result.state === 'RESET_TRIAL' ? 'הדמו חזר לניסיון פעיל' : 'תרחיש החיוב הוכן',
      detail: result.state === 'RESET_TRIAL'
        ? 'רעננו את דף הבית בחלון של משתמש הדמו.'
        :
        (result.checkoutPlan
          ? (result.checkoutPlan.amountAgorot == null
            ? 'בחרו תוכנית מהקטלוג במחיר המוגדר שלה • '
            : `בחרו בתוכנית "${result.checkoutPlan.name}" (₪${result.checkoutPlan.amountAgorot / 100} כולל מע״מ) • `)
          : '') +
        `${result.state} • מנוי ${result.subscriptionId}` +
        (result.attemptId ? ` • ניסיון ${result.attemptId}` : '') +
        ' • לא בוצעה פנייה לקארדקום',
      life: 8000,
      key: 'br',
    });
  }

  // ---------- Enter as demo user (primary or any delegated client) ----------
  //
  // Admin stays signed-in to Firebase. We use clientPanelService.setSelectedClient
  // so the auth interceptor adds `x-client-user-id` to every backend call —
  // backend returns the demo user's data. Same mechanism accountants use to
  // act on behalf of their clients. The banner in app.component.html shows the
  // "exit" button to return to the admin view.

  onEnterAsPrimary(profile: DemoProfileListItem): void {
    if (!profile.exists || this.busyProfileId()) return;
    if (profile.onboardingOwnerLogin) {
      this.openOnboardingOwner(profile);
      return;
    }
    if (!profile.firebaseId) {
      this.toastError(new Error('No firebaseId on profile'), 'משתמש דמו ללא firebaseId — נסה ליצור מחדש');
      return;
    }
    this.enterAsUser(profile.firebaseId, profile.label);
  }

  onEnterAsClient(profile: DemoProfileListItem, client: DemoSubUser): void {
    if (!profile.exists) return;
    if (!client.firebaseId) {
      this.toastError(new Error('No firebaseId on client'), 'לקוח דמו ללא firebaseId — נסה ליצור מחדש');
      return;
    }
    this.enterAsUser(client.firebaseId, client.label);
  }

  private openOnboardingOwner(profile: DemoProfileListItem): void {
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      this.toastError(undefined, 'יש לאפשר פתיחת טאב חדש כדי להיכנס למשתמש הדמו');
      return;
    }
    this.busyProfileId.set(profile.id);
    this.adminPanelService.openOnboardingDemo(profile.id).pipe(
      finalize(() => this.busyProfileId.set(null)),
    ).subscribe({
      next: ({ token }) => {
        if (tab.closed) return;
        try {
          openOnboardingDemoTab(tab, token);
        } catch (error) {
          tab.close();
          this.toastError(error, 'לא ניתן לפתוח את משתמש הדמו');
        }
      },
      error: (error) => {
        tab.close();
        this.toastError(error, 'לא ניתן לפתוח את משתמש הדמו');
      },
    });
  }

  private enterAsUser(firebaseId: string, label: string): void {
    this.clientPanelService.setSelectedClient(firebaseId, label);
    // Signal to /my-account that this is a fresh demo entrance — it should
    // show the "נתונים נמשכים מהבנק" loader for ~5s to simulate a real
    // user pulling their transactions, before falling through to the
    // normal sync polling.
    sessionStorage.setItem('tm.demoSimulateBankLoader', '1');
    // Await the view-as user data fetch BEFORE navigating, otherwise pages like
    // /my-account read userData in their ngOnInit before AuthService's
    // viewAsUserData is populated — and they'd render with the admin's name.
    this.authService.loadViewAsUserData().subscribe(() => {
      this.router.navigate(['/my-account']);
    });
  }

  // ---------- Result handlers ----------

  private onSeedSuccess(profile: DemoProfileListItem, result: DemoSeedResult): void {
    this.refresh();
    this.messageService.add({
      severity: 'success',
      summary: 'משתמש דמו נוצר',
      detail: profile.onboardingOwnerLogin ? result.email : `${result.email} / ${result.password}`,
      life: 8000,
      key: 'br',
    });
  }

  private onResetSuccess(
    profile: DemoProfileListItem,
    result: DemoResetResult,
  ): void {
    if (profile.supportsBillingQaScenario) this.preparedCheckout.set(null);
    this.refresh();
    const totalRows = Object.values(result.deletedRows ?? {}).reduce(
      (a, b) => a + b,
      0,
    );
    const detail = profile.onboardingOwnerLogin ? 'ההדגמה אופסה. יש לסגור את הטאב הקודם ולהיכנס שוב כמשתמש.' : result.existed
      ? `${totalRows} שורות נמחקו`
      : 'לא נמצא משתמש דמו - לא היה מה לאפס';
    this.messageService.add({
      severity: 'success',
      summary: profile.onboardingOwnerLogin ? 'הדמו אופס' : 'משתמש דמו נמחק',
      detail,
      life: 5000,
      key: 'br',
    });
  }

  private toastError(err: any, fallback: string): void {
    const detail = err?.error?.message ?? err?.message ?? fallback;
    this.messageService.add({
      severity: err?.status === 409 ? 'warn' : 'error',
      summary: err?.status === 409 ? 'אזהרה' : 'שגיאה',
      detail,
      life: 5000,
      key: 'br',
    });
  }
}
