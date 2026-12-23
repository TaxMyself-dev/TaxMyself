import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { OwnerPaymentAttempt, OwnerPaymentAttemptsService } from '../../services/owner-payment-attempts.service';
import { BillingStateService } from '../../services/billing-state.service';

@Component({
  standalone: true,
  selector: 'app-owner-payment-attempts',
  host: { '[class.compact]': 'compact()' },
  imports: [DecimalPipe, RouterLink],
  template: `
    <section class="payments" dir="rtl" aria-label="מצב התשלומים שלי">
      @if (!compact()) { <h1>מצב התשלומים שלי</h1>
        <p>כאן אפשר לראות מה קרה בכל ניסיון תשלום ולבדוק אם נדרשת פעולה נוספת.</p> }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (message()) { <p role="status" aria-live="polite">{{ message() }}</p> }
      @if (loading()) { <p role="status">טוענים את מצב התשלומים…</p> }
      @for (payment of displayed(); track payment.id) {
        <article [attr.aria-busy]="busy() === payment.id">
          <header><h2>{{ payment.active ? 'תהליך תשלום שטרם נסגר' : 'ניסיון תשלום' }}</h2>
            <span class="badge">{{ label(payment.status) }}</span></header>
          <dl>
            <div><dt>סכום כולל מע״מ</dt><dd>{{ payment.amountAgorot / 100 | number:'1.2-2' }} {{ payment.currency === 'ILS' ? '₪' : payment.currency }}</dd></div>
            <div><dt>תאריך התחלה</dt><dd>{{ date(payment.createdAt) }}</dd></div>
            <div><dt>מספר פנייה</dt><dd>{{ payment.id }}</dd></div>
            <div><dt>בדיקה אחרונה</dt><dd>{{ payment.lastCheckedAt ? date(payment.lastCheckedAt) : 'טרם בוצעה בדיקה' }}</dd></div>
          </dl>
          <p>{{ explanation(payment) }}</p>
          @if (payment.needsSupport) {
            <p>אם התוצאה נשארת לא ברורה אחרי בדיקה נוספת, יש לפנות לתמיכה עם מספר הפנייה שמופיע כאן.</p>
          }
          <div class="actions">
            @if (payment.canCheck) {
              <button type="button" [disabled]="busy() !== null" (click)="act(payment, 'CHECK')">{{ busy() === payment.id ? 'בודקים את מצב התשלום…' : 'בדיקת מצב תשלום' }}</button>
            }
            @if (payment.canComplete) {
              <button type="button" [disabled]="busy() !== null" (click)="act(payment, 'COMPLETE')">השלמת הפעלת המנוי</button>
            }
            @if (payment.canCancel) {
              <button class="secondary" type="button" [disabled]="busy() !== null" (click)="cancelId.set(payment.id)">ביטול תהליך התשלום</button>
            }
          </div>
          @if (cancelId() === payment.id) {
            <div class="confirmation" role="group" aria-label="אישור ביטול תהליך">
              <p>יש לסגור את חלון התשלום של CardCom לפני הביטול. הביטול סוגר את התהליך באפליקציה ואינו החזר כספי. תשלום שכבר בוצע עדיין ייבדק ויטופל.</p>
              <button type="button" [disabled]="busy() !== null" (click)="act(payment, 'CANCEL')">סגרתי את חלון התשלום, אישור ביטול</button>
              <button type="button" [disabled]="busy() !== null" (click)="cancelId.set(null)">חזרה</button>
            </div>
          }
        </article>
      }
      @if (!compact() && !loading() && !rows().length && !error()) { <p>אין ניסיונות תשלום להצגה.</p> }
      <nav>
        @if (compact()) { <a routerLink="/billing/payment-attempts">לכל התשלומים ובדיקת הסטטוס</a> }
        @else { <button type="button" [disabled]="loading() || busy() !== null" (click)="load()">רענון התצוגה</button>
          <a routerLink="/billing/plans">חזרה לבחירת מסלול</a> }
      </nav>
    </section>`,
  styles: [`
    :host { display:block; height:100%; overflow-y:auto; } :host.compact { height:auto; overflow:visible; } .payments { max-width:860px; margin:20px auto; padding:16px; color:#182230; }
    h1 {font-size:28px;} h2 {font-size:18px;margin:0;} p {line-height:1.7;}
    article {margin:16px 0;padding:22px;border:1px solid #dce3ec;border-radius:16px;background:#fff;}
    header,.actions,nav {display:flex;gap:12px;align-items:center;flex-wrap:wrap;}
    header {justify-content:space-between;} .badge {padding:6px 12px;background:#fff4d6;border-radius:16px;}
    dl {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;} dt {font-size:13px;color:#667085;} dd {margin:5px 0;font-weight:600;}
    button {padding:10px 16px;border:1px solid #192451;border-radius:8px;background:#192451;color:white;cursor:pointer;}
    button.secondary {background:white;color:#192451;} button:disabled {opacity:.55;cursor:wait;} a {color:#192451;text-decoration:underline;}
    .confirmation {padding:14px;background:#f4f6f9;border-radius:8px;margin-top:12px;}
    @media(max-width:540px){dl{grid-template-columns:1fr;}article{padding:16px;}}
  `]
})
export class OwnerPaymentAttemptsComponent implements OnInit {
  readonly compact = input(false);
  readonly stateChanged = output<void>();
  readonly rows = signal<OwnerPaymentAttempt[]>([]);
  readonly displayed = computed(() => this.compact() ? this.rows().filter(row => row.active) : this.rows());
  readonly loading = signal(false);
  readonly busy = signal<number | null>(null);
  readonly cancelId = signal<number | null>(null);
  readonly error = signal('');
  readonly message = signal('');
  private readonly api = inject(OwnerPaymentAttemptsService);
  private readonly billing = inject(BillingStateService);
  ngOnInit() { void this.load(); }
  async load() {
    if (this.loading() || this.busy() !== null) return;
    this.loading.set(true); this.error.set('');
    try { this.rows.set(await this.api.list()); }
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
      CAPTURED:'התשלום התקבל, הפעלת המנוי טרם הושלמה',COMPLETED:'הושלם',
      DECLINED:'התשלום נדחה',CANCELED:'התהליך בוטל',EXPIRED:'התהליך פג'} as Record<string,string>)[status] ?? 'נדרשת בדיקה';
  }
  explanation(p: OwnerPaymentAttempt) {
    if (p.status === 'COMPLETED') return 'הטיפול בתשלום הושלם.';
    if (p.status === 'CAPTURED') return 'התשלום כבר התקבל. אפשר להשלים את הפעלת המנוי ללא חיוב נוסף.';
    if (['CANCELED','DECLINED','EXPIRED'].includes(p.status)) return 'התהליך נסגר. ניתן לחזור לבחירת מסלול.';
    if (p.status === 'AWAITING_CUSTOMER') return 'טרם התקבל אישור תשלום. אפשר לבדוק אם התשלום הושלם.';
    return 'עדיין אין תוצאה סופית ומאומתת לתהליך הזה. יש לבדוק את מצב התשלום לפני ביצוע תשלום נוסף.';
  }
  async act(p: OwnerPaymentAttempt, action: 'CHECK' | 'COMPLETE' | 'CANCEL') {
    if (this.busy() !== null) return;
    this.busy.set(p.id); this.error.set(''); this.message.set('');
    try {
      const rows = await this.api.act(p, action); this.rows.set(rows); this.cancelId.set(null);
      const current = rows.find(row => row.id === p.id);
      this.message.set(action === 'CANCEL' ? 'תהליך התשלום בוטל באפליקציה.' :
        current?.status === 'COMPLETED' ? 'התשלום הושלם בהצלחה.' :
        current?.status === 'DECLINED' ? 'הבדיקה הסתיימה. התשלום נדחה.' :
        'הבדיקה הסתיימה. המצב העדכני מוצג בפרטי התשלום.');
      this.stateChanged.emit();
      await this.billing.refreshBillingState();
    } catch {
      this.error.set('לא ניתן להשלים את הפעולה כרגע. יש לרענן את התצוגה ולנסות שוב. אין לבצע תשלום נוסף כל עוד המצב אינו ברור.');
    } finally { this.busy.set(null); }
  }
}
