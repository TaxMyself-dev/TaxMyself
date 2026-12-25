import { Component, computed, inject, input, output } from '@angular/core';
import { ButtonComponent } from '../button/button.component';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { AutomationActivityService, Notice } from '../../services/automation-activity.service';

@Component({
  selector: 'app-work-activity',
  standalone: true,
  imports: [ButtonComponent],
  template: `
    @if (notice(); as n) { @if (!floating() || activity.dismissed() !== n.key) {
    <aside dir="rtl" [class.bubble]="floating()" aria-label="עדכון פעילות">
      <div class="summary" role="status" aria-live="polite">
        <span class="mark" aria-hidden="true">
          <i
            class="pi"
            [class.pi-spin]="n.busy"
            [class.pi-sync]="n.busy"
            [class.pi-question-circle]="!n.busy && !!n.questions"
            [class.pi-info-circle]="!n.busy && !n.questions && n.attention"
            [class.pi-check]="!n.busy && !n.questions && !n.attention"
          ></i>
        </span>
        <div class="copy">
          @if (floating() && name()) { <small>{{ name() }}</small> }
          <strong>{{ n.title }}</strong>
          @for (line of visibleLines(); track line) { <span>{{ line }}</span> }
        </div>
        @if (floating()) {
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
      @if (n.questions || n.lines.length > 1) {
      <div class="actions">
        @if (n.questions) {
        <app-p-button
          buttonText="לשאלות הסיווג"
          [buttonColor]="colors.YELLOW"
          [buttonSize]="sizes.AUTO"
          (onButtonClicked)="answer.emit(n.business)"
        />
        } @if (n.lines.length > 1) {
        <app-p-button
          [buttonText]="activity.expanded() ? 'פחות פרטים' : 'עוד פרטים'"
          [buttonColor]="colors.WHITE_BORDER"
          [buttonSize]="sizes.AUTO"
          (onButtonClicked)="toggle()"
        />
        }
      </div>
      }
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
        background: #f7faff;
        color: #1a2551;
        font: 15px/1.35 Simpler, Arial, sans-serif;
        text-align: right;
      }
      .summary,
      .actions {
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
        color: #40577a;
      }
      .mark {
        display: grid;
        place-items: center;
        width: 34px;
        height: 34px;
        border-radius: 50%;
        background: #dff5ea;
        color: #166753;
        flex: none;
      }
      .actions {
        margin-top: 10px;
        flex-wrap: wrap;
      }
      .bubble {
        position: fixed;
        z-index: 950;
        bottom: calc(24px + env(safe-area-inset-bottom));
        left: 20px;
        width: min(375px, calc(100vw - 40px));
        box-sizing: border-box;
        background: #1a2551;
        color: white;
        box-shadow: 0 8px 28px #0f1e4533;
        border-radius: 19px;
      }
      .bubble .copy span,
      .bubble small {
        color: #dae7ff;
      }
      .bubble .mark {
        background: #ebfd71;
        color: #1a2551;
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
  readonly answer = output<string>();
  readonly activity = inject(AutomationActivityService);
  readonly colors = ButtonColor;
  readonly sizes = ButtonSize;
  readonly visibleLines = computed(() => {
    const lines = this.notice()?.lines || [];
    return this.activity.expanded() ? lines : lines.slice(0, 1);
  });
  toggle() {
    this.activity.expanded.update((value) => !value);
  }
}
