import { Component, inject, input } from '@angular/core';
import { ButtonComponent } from '../button/button.component';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { AutomationActivityService, Notice } from '../../services/automation-activity.service';

@Component({
  selector: 'app-work-activity',
  standalone: true,
  imports: [ButtonComponent],
  template: `
    @if (notice(); as n) { @if (activity.dismissed() !== n.key) {
    <aside dir="rtl" [class.bubble]="floating()" aria-label="עדכון פעילות">
      <div class="summary" role="status" aria-live="polite">
        <span class="mark" aria-hidden="true">
          <i
            class="pi"
            [class.pi-spin]="n.busy"
            [class.pi-sync]="n.busy"
            [class.pi-check]="!n.busy"
          ></i>
        </span>
        <div class="copy">
          @if (floating() && name()) { <small>{{ name() }}</small> }
          <strong>{{ n.title }}</strong>
          @for (line of n.lines; track line) { <span>{{ line }}</span> }
        </div>
        @if (floating() || !n.busy) {
        <app-p-button
          title="סגירת העדכון"
          [iconOnly]="true"
          buttonText="סגירת העדכון"
          icon="pi pi-times"
          [buttonColor]="colors.WHITE_BORDER"
          [buttonSize]="sizes.AUTO"
          (onButtonClicked)="activity.dismissed.set(n.key)"
        />
        }
      </div>
    </aside>
    } }
  `,
  styles: [
    `
      :host {
        display: contents;
      }
      aside {
        min-width: 0;
        padding: 12px 14px;
        border-radius: 14px;
        background: var(--night-sky, #f7faff);
        color: var(--night-navy, #1a2551);
        font: 15px/1.35 Simpler, Arial, sans-serif;
        text-align: right;
      }
      .summary {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .copy {
        display: grid;
        gap: 3px;
        min-width: 0;
        flex: 1;
        overflow-wrap: anywhere;
      }
      .copy strong {
        font-size: 17px;
      }
      .copy span,
      small {
        color: var(--night-blue, #40577a);
      }
      .mark {
        display: grid;
        place-items: center;
        width: 34px;
        height: 34px;
        border-radius: 50%;
        background: var(--night-mint, #dff5ea);
        color: var(--night-good, #166753);
        flex: none;
      }
      .bubble {
        position: fixed;
        z-index: 950;
        bottom: calc(24px + env(safe-area-inset-bottom));
        left: 20px;
        width: min(375px, calc(100vw - 40px));
        box-sizing: border-box;
        background: var(--night-expense, #1a2551);
        color: var(--night-page, white);
        box-shadow: 0 8px 28px #0f1e4533;
        border-radius: 19px;
      }
      .bubble .copy span,
      .bubble small {
        color: var(--night-ink, #dae7ff);
      }
      .bubble .mark {
        background: var(--night-lime, #ebfd71);
        color: var(--night-onlime, #1a2551);
      }
      @media (max-width: 600px) {
        .bubble {
          bottom: calc(84px + env(safe-area-inset-bottom));
          left: 12px;
          width: calc(100vw - 24px);
        }
        aside {
          padding: 10px;
        }
        .copy strong {
          font-size: 16px;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .pi-spin {
          animation: none;
        }
      }
    `,
  ],
})
export class WorkActivityComponent {
  readonly notice = input<Notice | null>(null);
  readonly floating = input(false);
  readonly name = input('');
  readonly activity = inject(AutomationActivityService);
  readonly colors = ButtonColor;
  readonly sizes = ButtonSize;
}
