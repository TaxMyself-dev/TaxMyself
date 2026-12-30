import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BillingStateService } from '../services/billing-state.service';

@Component({
  selector: 'app-trial-history-notice',
  standalone: true,
  host:{'[style.display]':'visible() ? "block" : "none"'},
  imports: [RouterLink],
  template: `
    @if (visible()) {
      <aside dir="rtl" aria-label="טווח הנתונים בתקופת הניסיון">
        <i class="pi pi-calendar" aria-hidden="true"></i>
        <span>
          <strong>רוצים לראות את התמונה המלאה?</strong>
          @if (kind() === 'mail') {
            בתקופת הניסיון אנחנו מביאים לכם מסמכים מהחודש הנוכחי ומשני החודשים הקודמים.
          } @else {
            בתקופת הניסיון אנחנו מביאים לכם תנועות מהחודש הנוכחי ומשני החודשים הקודמים.
          }
          שדרגו למנוי וגלו מה קרה גם בחודשים שלפני כן.
        </span>
        <a routerLink="/billing/plans">לשדרוג ולתמונה המלאה</a>
      </aside>
    }`,
  styles: [`
    aside { display:flex; flex-wrap:wrap; align-items:center; gap:.65rem; padding:.85rem 1rem;
      background:var(--night-sky, #f5f8ff); color:var(--night-navy, #1a2551); border:1px solid var(--night-line, #dce3ec); border-radius:18px; margin:0; font-size:.95rem; line-height:1.5 }
    :host{width:100%;font-family:inherit;}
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
    const start = this.start();
    return this.kind() !== 'flow' || (!!start && start < new Date(year, month - 3, 1));
  });
}
