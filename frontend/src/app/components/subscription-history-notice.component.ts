import { ButtonComponent } from './button/button.component';
import { ButtonSize } from './button/button.enum';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BillingStateService } from '../services/billing-state.service';
import { AuthService } from '../services/auth.service';

@Component({
  standalone:true,selector:'app-subscription-history-notice',imports:[RouterLink,ButtonComponent],host:{'[style.display]':'visible() ? "block" : "none"'},
  template:`
    @if (visible(); as notice) {
      <aside dir="rtl" aria-label="מה קורה עם הנתונים אחרי הפעלת המנוי">
        <header><strong>המנוי פעיל — כדאי לדעת</strong>
          <app-p-button buttonText="סגירת ההודעה" [iconOnly]="true" icon="pi pi-times" variant="text" [buttonSize]="size.ICON" (onButtonClicked)="dismiss()" /></header>
        @if (notice.bankIncluded) {
          <p>אם כבר חיברתם חשבון בנק, השלמת היסטוריית התנועות מתחילה אוטומטית לפי הזכאות. אפשר לעקוב אחר ההתקדמות והכשלים בסטטוס הסנכרון בדף הבית.</p>
        }
        <p>בחיבור תיבת מייל נמשכים אוטומטית מסמכים מהחודש הנוכחי ומשני החודשים הקודמים.
          מסמכים מתקופה מוקדמת יותר מושכים ידנית מהגדרות המייל, לפי הטווח שזמין במנוי.</p>
        <a routerLink="/settings" [queryParams]="{tab:'permissions'}">למשיכת מסמכים נוספים מהמייל</a>
      </aside>
    }`,
  styles:[`
    aside {padding:18px 20px;margin:0;background:#f0f8f5;border:1px solid #c7ded7;border-radius:18px;color:#1a2551;min-width:0;overflow-wrap:anywhere;} :host{width:100%;font-family:inherit;}
    header{display:flex;justify-content:space-between;gap:16px;align-items:center;}p{line-height:1.7;margin:12px 0;}
    header app-p-button{flex:none;}
    a{color:inherit;font-weight:600;text-decoration:underline;}
  `],
})
export class SubscriptionHistoryNoticeComponent {
  readonly size=ButtonSize;
  private readonly billing=inject(BillingStateService);
  private readonly auth=inject(AuthService);
  private readonly dismissed=signal<number|null>(null);
  readonly visible=computed(()=>{
    const notice=this.billing.billingState()?.upgradeNotice;
    if (!notice) return null;
    const owner=this.auth.getCurrentAuthUser()?.uid;
    if (!notice || !owner || this.billing.hasBillingOverride() || this.billing.effectiveStatus()!=='ACTIVE' ||
      this.dismissed()===notice.id || localStorage.getItem('tm.upgradeGuidance.'+owner)===String(notice.id)) return null;
    return notice;
  });
  dismiss() {
    const notice=this.visible(), owner=this.auth.getCurrentAuthUser()?.uid;
    if(!notice||!owner)return;
    localStorage.setItem('tm.upgradeGuidance.'+owner,String(notice.id));
    this.dismissed.set(notice.id);
  }
}
