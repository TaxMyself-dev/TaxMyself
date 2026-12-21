import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BillingStateService } from '../services/billing-state.service';

@Component({
  selector: 'app-trial-history-notice',
  standalone: true,
  imports: [RouterLink],
  template: `
    @if (visible()) {
      <aside dir="rtl">
        <i class="pi pi-calendar" aria-hidden="true"></i>
        <span>
          @if (kind() === 'mail') {
            בתקופת הניסיון אפשר למשוך מסמכים מהחודש הנוכחי ומשני החודשים הקודמים, מתחילת השנה לכל המוקדם.
          } @else {
            @if (kind() === 'flow') { <strong>ייתכן שחלק מהתקופה חסר.</strong> }
            בתקופת הניסיון הסנכרון הבנקאי כולל את החודש הנוכחי ושני החודשים הקודמים.
          }
        </span>
        <a routerLink="/billing/plans">{{ kind() === 'mail' ? 'למשיכה מתחילת השנה' : 'לסנכרון של עד שנה אחורה' }}</a>
      </aside>
    }`,
  styles: [`
    aside { display:flex; flex-wrap:wrap; align-items:center; gap:.65rem; padding:.85rem 1rem;
      background:#f0f8fa; color:#164756; border-radius:12px; margin:.65rem 0; font-size:.95rem; line-height:1.5 }
    span { flex:1 1 15rem } a { color:inherit; font-weight:600; text-underline-offset:3px }
  `],
})
export class TrialHistoryNoticeComponent {
  readonly kind = input<'home' | 'flow' | 'mail'>('home');
  readonly start = input<Date | null>(null);
  private readonly billing = inject(BillingStateService);
  readonly visible = computed(() => {
    if (this.billing.effectiveStatus() !== 'TRIAL' || this.billing.hasBillingOverride() ||
        this.billing.billingState()?.subscription?.billingAccessMode === 'COMPLIMENTARY_FULL') return false;
    const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).split('-').map(Number);
    if (this.kind() === 'mail') return month > 3;
    const start = this.start();
    return this.kind() !== 'flow' || (!!start && start < new Date(year, month - 3, 1));
  });
}
