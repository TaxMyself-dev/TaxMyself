import { ButtonComponent } from './button/button.component';
import { ButtonSize } from './button/button.enum';
import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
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
    aside {padding:18px 20px;margin:0;background:var(--night-mint, #f0f8f5);border:1px solid var(--night-line, #c7ded7);border-radius:18px;color:var(--night-navy, #1a2551);min-width:0;overflow-wrap:anywhere;} :host{width:100%;font-family:inherit;}
    header{display:flex;justify-content:space-between;gap:16px;align-items:center;}p{line-height:1.7;margin:12px 0;}
    header app-p-button{flex:none;}
    a{color:inherit;font-weight:600;text-decoration:underline;}
  `],
})
export class SubscriptionHistoryNoticeComponent {
  readonly size=ButtonSize;
  private readonly billing=inject(BillingStateService);
  private readonly auth=inject(AuthService);
  private readonly active=signal<{id:number;bankIncluded:boolean}|null>(null);
  readonly visible=this.active.asReadonly();
  private activeOwner:string|null=null;
  private closeTimer:ReturnType<typeof setTimeout>|undefined;

  constructor() {
    inject(DestroyRef).onDestroy(()=>this.clearTimer());
    effect(()=>{
      const notice=this.billing.billingState()?.upgradeNotice;
      const owner=this.auth.getCurrentAuthUser()?.uid;
      const eligible=notice && owner && !this.billing.hasBillingOverride() && this.billing.effectiveStatus()==='ACTIVE';
      untracked(()=>{
        if(!eligible || !notice || !owner) { this.hide(); return; }
        if(this.activeOwner===owner && this.active()?.id===notice.id) {
          this.active.set(notice);
          return;
        }
        this.hide();
        const key='tm.upgradeGuidance.'+owner;
        if(localStorage.getItem(key)===String(notice.id))return;
        // Record exposure immediately so navigation/reload never repeats this event.
        localStorage.setItem(key,String(notice.id));
        this.activeOwner=owner;
        this.active.set(notice);
        this.closeTimer=setTimeout(()=>this.hide(),20_000);
      });
    });
  }
  private clearTimer() {
    if(this.closeTimer!==undefined)clearTimeout(this.closeTimer);
    this.closeTimer=undefined;
  }
  private hide() {
    this.clearTimer();
    this.active.set(null);
    this.activeOwner=null;
  }
  dismiss() { this.hide(); }
}
