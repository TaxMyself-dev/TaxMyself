import { Component, computed, effect, input, signal } from '@angular/core';

@Component({
  selector: 'app-setup-result-progress',
  standalone: true,
  host: {'[hidden]': 'finished() && !saving() && dismissed()'},
  template: `
    @let value = visibleProgress();
    <div class="progress-caption">
      <span class="progress-status" role="status">
        @if (!finished() || saving()) { <i class="pi pi-spinner pi-spin" aria-hidden="true"></i> }
        @if (saving()) {
          <span>הסיווג הושלם, מתבצעת שמירה</span>
        } @else if (!value && !finished()) {
          {{loading() ? 'טוענים את תוצאות הסיווג…' : 'בודקים את התנועות שלך…'}}
        }
      </span>
      <span class="progress-end">
        @if (value) { <bdi>{{value.percent}}%</bdi> }
        @if (finished() && !saving()) {
          <button type="button" aria-label="סגירת פס ההתקדמות" (click)="dismissed.set(true)">
            <i class="pi pi-times" aria-hidden="true"></i>
          </button>
        }
      </span>
    </div>
    @if (value) {
      <progress aria-label="התקדמות הסיווג" [value]="value.completed" [max]="value.total"></progress>
    } @else if (!finished()) {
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
  readonly saving = input(false);
  readonly finished = input(false);
  readonly dismissed = signal(false);
  readonly progress = input<{ completed: number; total: number; percent: number } | null>(null);
  readonly visibleProgress = computed(() => {
    const value = this.progress();
    return value?.percent === 100 && !this.finished() ? null : value;
  });

  constructor() {
    effect(() => {
      if (!this.finished() || this.saving()) this.dismissed.set(false);
    });
  }
}
