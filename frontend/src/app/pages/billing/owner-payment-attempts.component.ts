import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { FormsModule } from '@angular/forms';
import { CheckboxModule } from 'primeng/checkbox';
import { paymentProgressMessage } from './payment-progress-message';
import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { OwnerPaymentAttempt, OwnerPaymentAttemptsService } from '../../services/owner-payment-attempts.service';
import { BillingStateService } from '../../services/billing-state.service';

@Component({
  standalone: true,
  selector: 'app-owner-payment-attempts',
  host: { '[class.compact]': 'compact()' },
  imports: [DecimalPipe, RouterLink, ButtonComponent, FormsModule, CheckboxModule],
  template: `
    <section class="payments" dir="rtl" aria-label="מצב התשלומים שלי">
      @if (!compact()) { <h1>מצב התשלומים שלי</h1>
        <p>כאן אפשר לראות מה קרה בכל ניסיון תשלום ולבדוק אם נדרשת פעולה נוספת.</p> }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (loading()) { <p role="status">טוענים את מצב התשלומים…</p> }
      @for (payment of displayed(); track payment.id) {
        <article [attr.aria-busy]="busy() === payment.id">
          <header><h2>{{ payment.active ? 'תהליך תשלום שטרם נסגר' : 'ניסיון תשלום' }}</h2>
            <span class="badge">{{ payment.progress ? paymentProgressMessage(payment.progress).title : label(payment.status) }}</span></header>
          <dl>
            <div><dt>סכום כולל מע״מ</dt><dd>{{ payment.amountAgorot / 100 | number:'1.2-2' }} {{ payment.currency === 'ILS' ? '₪' : payment.currency }}</dd></div>
            <div><dt>תאריך התחלה</dt><dd>{{ date(payment.createdAt) }}</dd></div>
            <div><dt>מספר פנייה</dt><dd>{{ payment.id }}</dd></div>
            <div><dt>בדיקה אחרונה</dt><dd>{{ payment.lastCheckedAt ? date(payment.lastCheckedAt) : 'טרם בוצעה בדיקה' }}</dd></div>
          </dl>
          @if (!results()[payment.id]) { <p>{{ explanation(payment) }}</p> }
          @if (results()[payment.id]; as result) {
            <div class="check-result" [class.check-result--success]="result.success" role="status"
              aria-live="polite" tabindex="-1" [id]="'payment-result-' + payment.id">
              <strong>{{ result.title }}</strong>
              <p>{{ result.detail }}</p>
            </div>
          } @else if (payment.lastCheckOutcome === 'UNAVAILABLE') {
            <div class="check-result" role="status">
              <strong>הבדיקה האחרונה נכשלה</strong>
              <p>לא התקבלה תשובה שמאפשרת לדעת אם התשלום בוצע. אין לבצע תשלום נוסף. אפשר לבדוק שוב או לפנות לתמיכה עם מספר הפנייה.</p>
            </div>
          }
          @if (payment.needsSupport) {
            <p>אם התוצאה נשארת לא ברורה אחרי בדיקה נוספת, יש לפנות לתמיכה עם מספר הפנייה שמופיע כאן.</p>
          }
          <div class="actions">
            @if (payment.canCheck) {
              <app-p-button buttonText="בדיקת מצב תשלום" [buttonColor]="color.BLACK" [buttonSize]="size.AUTO" [disabled]="busy() !== null" [isLoading]="busy() === payment.id" (onButtonClicked)="act(payment, 'CHECK')" />
            }
            @if (payment.canComplete) {
              <app-p-button [buttonText]="payment.progress?.subscriptionActive ? 'ניסיון נוסף להשלמת הטיפול' : payment.progress ? 'השלמת הפעלת המנוי' : 'השלמת הטיפול בתשלום'" [buttonColor]="color.BLACK" [buttonSize]="size.AUTO" [disabled]="busy() !== null" (onButtonClicked)="act(payment, 'COMPLETE')" />
            }
            @if (payment.canCancel) {
              <app-p-button buttonText="ביטול תהליך התשלום" variant="outlined" [buttonSize]="size.AUTO" [disabled]="busy() !== null" (onButtonClicked)="openCancellation(payment.id)" />
            }
          </div>
          @if (cancelId() === payment.id) {
            <div class="confirmation" role="group" aria-label="אישור ביטול תהליך">
              @if (payment.isHosted) { <p>יש לסגור את חלון התשלום לפני הביטול.</p> }
              <p>הביטול סוגר את התהליך באפליקציה ואינו החזר כספי. תשלום שכבר בוצע עדיין ייבדק ויטופל.</p>
              @if (payment.lastCheckOutcome === 'NOT_FOUND') {
                <p>לא נמצא תשלום עבור הניסיון הזה. יש לוודא שלא שילמתם בדרך אחרת לפני הביטול.</p>
                <div class="cancel-acknowledgement"><p-checkbox [binary]="true" [inputId]="'cancel-payment-' + payment.id" [ngModel]="confirmNotFound()" (ngModelChange)="confirmNotFound.set($event)" /><label [for]="'cancel-payment-' + payment.id">בדקתי שלא שילמתי בדרך אחרת ואני מאשר לסגור את הניסיון הזה.</label></div>
              }
              <app-p-button [buttonText]="payment.isHosted ? 'סגרתי את חלון התשלום, אישור ביטול' : 'אישור ביטול הניסיון'" [buttonColor]="color.BLACK" [buttonSize]="size.AUTO" [disabled]="busy() !== null || (payment.lastCheckOutcome === 'NOT_FOUND' && !confirmNotFound())" (onButtonClicked)="act(payment, 'CANCEL')" />
              <app-p-button buttonText="חזרה" variant="text" [buttonSize]="size.AUTO" [disabled]="busy() !== null" (onButtonClicked)="cancelId.set(null)" />
            </div>
          }
        </article>
      }
      @if (!compact() && !loading() && !rows().length && !error()) { <p>אין ניסיונות תשלום להצגה.</p> }
      <nav>
        @if (compact()) { <a routerLink="/billing/payment-attempts">לכל התשלומים ובדיקת הסטטוס</a> }
        @else { <app-p-button buttonText="רענון התצוגה" icon="pi pi-refresh" [buttonSize]="size.AUTO" [disabled]="loading() || busy() !== null" (onButtonClicked)="load()" />
          <a routerLink="/billing/plans">חזרה לבחירת מסלול</a> }
      </nav>
    </section>`,
  styles: [`
    :host { display:block; height:100%; overflow-y:auto; } :host.compact { height:auto; overflow:visible; } .payments { max-width:860px; margin:20px auto; padding:16px; color:var(--night-navy, #1a2551); }
    h1 {font-size:28px;} h2 {font-size:18px;margin:0;} p {line-height:1.7;}
    article {margin:16px 0;padding:22px;border:1px solid var(--night-line, #dce3ec);border-radius:16px;background:var(--night-panel, #fff);}
    header,.actions,nav {display:flex;gap:12px;align-items:center;flex-wrap:wrap;}
    header {justify-content:space-between;} .badge {padding:6px 12px;background:var(--night-sand, #fff4d6);border-radius:16px;}
    dl {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;} dt {font-size:13px;color:var(--night-muted, #667085);} dd {margin:5px 0;font-weight:600;}
    a {color:var(--night-ink, #192451);text-decoration:underline;} .cancel-acknowledgement{display:flex;gap:10px;align-items:flex-start;margin-block:12px;}
    .check-result {padding:16px;margin:16px 0;background:var(--night-sand, #fff4d6);border:1px solid var(--night-action, #e9c56a);border-radius:10px;}
    .check-result p {margin-bottom:0;} .check-result--success {background:var(--night-mint, #ecfdf3);border-color:var(--night-action, #75c99a);}
    .confirmation {padding:14px;background:var(--night-sky, #f4f6f9);border-radius:8px;margin-top:12px;}
    @media(max-width:540px){dl{grid-template-columns:1fr;}article{padding:16px;}}
  `]
})
export class OwnerPaymentAttemptsComponent implements OnInit {
  readonly color=ButtonColor;
  readonly size=ButtonSize;
  readonly paymentProgressMessage = paymentProgressMessage;
  readonly compact = input(false);
  readonly stateChanged = output<void>();
  readonly rows = signal<OwnerPaymentAttempt[]>([]);
  readonly displayed = computed(() => this.compact() ? this.rows().filter(row => row.active || !!this.results()[row.id]) : this.rows());
  readonly loading = signal(false);
  readonly busy = signal<number | null>(null);
  readonly confirmNotFound = signal(false);
  readonly cancelId = signal<number | null>(null);
  readonly error = signal('');
  readonly results = signal<Record<number, {title: string; detail: string; success: boolean}>>({});
  private readonly api = inject(OwnerPaymentAttemptsService);
  private readonly billing = inject(BillingStateService);
  ngOnInit() { void this.load(); }
  async load() {
    if (this.loading() || this.busy() !== null) return;
    this.loading.set(true); this.error.set('');
    try { this.rows.set(await this.api.list()); this.results.set({}); this.cancelId.set(null); }
    catch { this.error.set('לא הצלחנו לטעון את מצב התשלומים. אפשר לנסות שוב.'); }
    finally { this.loading.set(false); }
  }
  date(value: string) {
    return new Intl.DateTimeFormat('he-IL', {timeZone: 'Asia/Jerusalem', day:'2-digit', month:'2-digit',
      year:'numeric', hour:'2-digit', minute:'2-digit'}).format(new Date(value));
  }
  label(status: string) {
    return ({CREATED:'נוצר',AWAITING_CUSTOMER:'ממתין לתשלום',PROCESSING:'בבדיקה',
      UNKNOWN:'תוצאת התשלום אינה ידועה',MANUAL_REVIEW:'נדרשת בדיקה',
      CAPTURED:'התשלום התקבל, הטיפול טרם הושלם',COMPLETED:'הושלם',
      DECLINED:'התשלום נדחה',CANCELED:'התהליך בוטל',EXPIRED:'התהליך פג'} as Record<string,string>)[status] ?? 'נדרשת בדיקה';
  }
  openCancellation(id: number) { this.confirmNotFound.set(false); this.cancelId.set(id); }
  explanation(p: OwnerPaymentAttempt) {
    if (p.progress) return paymentProgressMessage(p.progress).detail;
    if (p.lastCheckOutcome === 'NOT_FOUND' && p.active) return p.canCancel
      ? 'לא נמצא תשלום עבור הניסיון הזה. אפשר לבטל את הניסיון לאחר אישור שלא שילמתם בדרך אחרת.'
      : 'לא נמצא תשלום עבור הניסיון הזה, אך לא ניתן לבטל אותו כרגע. אפשר לבדוק שוב את מצב התשלום או לפנות לתמיכה.';

    if (p.status === 'COMPLETED') return 'הטיפול בתשלום הושלם.';
    if (p.status === 'CAPTURED') return 'התשלום כבר התקבל. אפשר להשלים את הטיפול בתשלום ללא חיוב נוסף.';
    if (['CANCELED','DECLINED','EXPIRED'].includes(p.status)) return 'התהליך נסגר. ניתן לחזור לבחירת מסלול.';
    if (p.status === 'AWAITING_CUSTOMER') return 'טרם התקבל אישור תשלום. אפשר לבדוק אם התשלום הושלם.';
    return 'עדיין אין תוצאה סופית ומאומתת לתהליך הזה. יש לבדוק את מצב התשלום לפני ביצוע תשלום נוסף.';
  }
  private setResult(id: number, result: {title: string; detail: string; success: boolean}) {
    this.results.update(results => ({...results, [id]:result}));
    setTimeout(() => document.getElementById('payment-result-' + id)?.focus(), 0);
  }
  async act(p: OwnerPaymentAttempt, action: 'CHECK' | 'COMPLETE' | 'CANCEL') {
    if (this.busy() !== null) return;
    if (action === 'CANCEL' && p.lastCheckOutcome === 'NOT_FOUND' && !this.confirmNotFound()) return;
    this.busy.set(p.id); this.error.set('');
    try {
      const rows = await this.api.act(p, action); this.rows.set(rows); this.cancelId.set(null);
      const current = rows.find(row => row.id === p.id);
      this.setResult(p.id, action === 'CANCEL'
        ? {title:'תהליך התשלום בוטל באפליקציה', detail:'אפשר לחזור לבחירת מסלול. הביטול אינו החזר כספי.',success:true}
        : current?.status === 'COMPLETED'
        ? {title:'התשלום הושלם בהצלחה',detail:'הטיפול בתשלום הושלם. מצב המנוי עודכן.',success:true}
        : current?.status === 'DECLINED'
        ? {title:'התשלום נדחה',detail:'התקבלה תשובה שהתשלום נדחה. אפשר לחזור לבחירת מסלול ולנסות שוב.',success:false}
        : current?.lastCheckOutcome === 'NOT_FOUND'
        ? {title:'לא נמצא תשלום עבור הניסיון הזה', detail:current.canCancel
          ? 'אפשר לבטל את הניסיון באמצעות הכפתור למטה, לאחר אישור שלא שילמתם בדרך אחרת, ואז לחזור לבחירת מסלול.'
          : 'לא ניתן לבטל כרגע. אפשר לבדוק שוב את מצב התשלום או לפנות לתמיכה עם מספר הפנייה.',success:false}
        : current?.lastCheckOutcome === 'UNAVAILABLE'
        ? {title:'בדיקת מצב התשלום נכשלה',detail:'לא הצלחנו לקבל תשובה מאומתת לגבי התשלום. עדיין לא ידוע אם הכסף נגבה. אין לבצע תשלום נוסף. אפשר לבדוק שוב או לפנות לתמיכה עם מספר הפנייה.',success:false}
        : current?.progress
        ? {...paymentProgressMessage(current.progress), success:current.progress.subscriptionActive}
        : current?.status === 'CAPTURED'
        ? {title:'התשלום התקבל, הטיפול טרם הושלם',detail:'אין צורך לשלם שוב. אפשר להשלים את הטיפול בתשלום באמצעות הכפתור שמופיע כאן, או לפנות לתמיכה אם ההמתנה נמשכת.',success:false}
        : {title:'עדיין לא ניתן לקבוע אם התשלום הושלם',detail:'הבדיקה לא סיפקה תוצאה סופית. אין לבצע תשלום נוסף. יש לפנות לתמיכה עם מספר הפנייה כדי לברר את הגבייה.',success:false});
      this.stateChanged.emit();
      await this.billing.refreshBillingState().catch(() => undefined);
    } catch {
      this.setResult(p.id, {title:'לא הצלחנו להשלים את הבקשה',
        detail:'לא התקבלה תוצאה חדשה. יש לרענן את התצוגה ולנסות שוב. אין לבצע תשלום נוסף כל עוד המצב אינו ברור.',success:false});
    } finally { this.busy.set(null); }
  }
}
