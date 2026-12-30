import { Component, input } from '@angular/core';

@Component({
  selector: 'app-setup-result-progress',
  standalone: true,
  template: `
    @let value = saving() ? completedProgress : progress();
    <div class="progress-caption">
      <span class="progress-status" role="status">
        @if (saving()) {
          <span data-result-saving>הסיווג הושלם מתבצעת שמירה של הנתונים, ניתן להמשיך בתהליך</span>
        } @else {
          <i class="pi pi-spinner pi-spin" aria-hidden="true"></i>
          @if (!value) {
            {{loading() ? 'טוענים את תוצאות הסיווג…' : 'בודקים את התנועות שלך…'}}
          }
        }
      </span>
      <span class="progress-end">
        @if (value) { <bdi>{{value.percent}}%</bdi> }
      </span>
    </div>
    @if (value) {
      <progress aria-label="התקדמות הסיווג" [value]="value.completed" [max]="value.total"></progress>
    } @else {
      <progress [attr.aria-label]="loading() ? 'טעינת תוצאות הסיווג' : 'בדיקת התנועות'"></progress>
    }
  `,
  styles: [`
    :host { display:block; margin-block:12px; color:var(--night-good, #204f56); font-size:13px; }
    .progress-caption { display:flex; justify-content:space-between; align-items:center; gap:8px; direction:rtl; }
    .progress-status { display:inline-flex; align-items:center; gap:6px; }
    .progress-status i { color:var(--night-action, #23846d); }
    .progress-end { display:inline-flex; align-items:center; gap:6px; }
    @media(prefers-reduced-motion:reduce) { .progress-status i { animation:none; } }
    progress { display:block; width:100%; height:8px; accent-color:var(--night-action, #23846d); margin-top:5px; }
    progress::-webkit-progress-bar { background:var(--night-mint, #dceee8); border-radius:8px; }
    progress::-webkit-progress-value { background:var(--night-action, #23846d); border-radius:8px; }
  `],
})
export class SetupResultProgressComponent {
  readonly loading = input(false);
  readonly saving = input(false);
  readonly completedProgress = {completed: 100, total: 100, percent: 100};
  readonly progress = input<{ completed: number; total: number; percent: number } | null>(null);
}
