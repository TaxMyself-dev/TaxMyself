import { Component, effect, input, signal } from '@angular/core';

@Component({
  selector: 'app-setup-result-progress',
  standalone: true,
  host: {'[hidden]': 'finished() && dismissed()'},
  template: `
    @let value = progress();
    <div class="progress-caption">
      <span class="progress-status">
        @if (!finished()) { <i class="pi pi-spinner pi-spin" aria-hidden="true"></i> }
        @if (value) {
          @if (finished()) { <span>הצגת התוצאות הושלמה ·</span> }
          {{value.completed}} מתוך {{value.total}} תנועות קיבלו תוצאה
        } @else {
          {{finished() ? 'הצגת התוצאות הושלמה' : loading() ? 'טוענים את תוצאות הסיווג…' : 'בודקים את התנועות שלך…'}}
        }
      </span>
      <span class="progress-end">
        @if (finished()) { <bdi>100%</bdi> } @else if (value) { <bdi>{{visiblePercent(value.percent)}}%</bdi> }
        @if (finished()) {
          <button type="button" aria-label="סגירת פס ההתקדמות" (click)="dismissed.set(true)">
            <i class="pi pi-times" aria-hidden="true"></i>
          </button>
        }
      </span>
    </div>
    @if (finished()) {
      <progress aria-label="הצגת התוצאות הושלמה" value="100" max="100"></progress>
    } @else if (value) {
      <progress aria-label="התקדמות הסיווג" [value]="visibleCompleted(value.completed, value.total)" [max]="value.total"></progress>
    } @else {
      <progress [attr.aria-label]="loading() ? 'טעינת תוצאות הסיווג' : 'בדיקת התנועות'"></progress>
    }
  `,
  styles: [`
    :host { display:block; margin-block:12px; color:#204f56; font-size:13px; }
    .progress-caption { display:flex; justify-content:space-between; align-items:center; gap:8px; direction:rtl; }
    .progress-status { display:inline-flex; align-items:center; gap:6px; }
    .progress-status i { color:#23846d; }
    :host([hidden]) { display:none; }
    .progress-end { display:inline-flex; align-items:center; gap:6px; }
    .progress-end button { display:grid; place-items:center; width:28px; height:28px; border:0; border-radius:50%; background:#edf6f2; color:inherit; cursor:pointer; }
    @media(prefers-reduced-motion:reduce) { .progress-status i { animation:none; } }
    progress { display:block; width:100%; height:8px; accent-color:#23846d; margin-top:5px; }
    progress::-webkit-progress-bar { background:#dceee8; border-radius:8px; }
    progress::-webkit-progress-value { background:#23846d; border-radius:8px; }
  `],
})
export class SetupResultProgressComponent {
  readonly loading = input(false);
  readonly finished = input(false);
  readonly dismissed = signal(false);

  constructor() {
    effect(() => {
      if (!this.finished()) this.dismissed.set(false);
    });
  }

  visiblePercent(percent: number) { return Math.min(99.9, percent); }
  visibleCompleted(completed: number, total: number) {
    return completed === total ? total * .999 : completed;
  }

  readonly progress = input<{ completed: number; total: number; percent: number } | null>(null);
}
