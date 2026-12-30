import { Component, computed, input, output } from '@angular/core';
import { AgentVoice } from '../dev-agent/agent-voice';

@Component({
  selector: 'app-setup-dictation',
  standalone: true,
  template: `
    <button type="button" [class.recording]="mine() && voice().active"
      [attr.aria-label]="!mine() || !voice().active ? 'התחלת הקלטה' : voice().state() === 'connecting' ? 'ביטול התחברות למיקרופון' : 'סיום ותמלול'"
      [disabled]="disabled() || (voice().active && (!mine() || voice().state() === 'processing'))"
      (click)="toggle.emit()">
      @if (mine() && (voice().state() === 'connecting' || voice().state() === 'processing')) {
        <i class="pi pi-spinner pi-spin" aria-hidden="true"></i>
      } @else if (mine() && voice().state() === 'recording') {
        <i class="pi pi-stop-circle" aria-hidden="true"></i>
      } @else {
        <img src="assets/owner-onboarding/microphone.svg" alt="" />
      }
    </button>
    @if (mine() && voice().state() === 'recording') {
      <div class="wave" dir="ltr" aria-hidden="true">
        @for (scale of waveScales(); track $index) {<i [style.transform]="'scaleY(' + scale + ')'"></i>}
      </div>
    }
    @if (mine() && voice().active) {
      <span role="status" [class.status-only]="voice().state() === 'recording'">
        {{voice().state() === 'connecting' ? 'מתחברים למיקרופון…' : voice().state() === 'processing' ? 'מתמללים…' : 'מקליטים'}}
      </span>
    }
  `,
  styles: [`
    :host { position:absolute; inset:0; pointer-events:none; }
    button { position:absolute; inset-block-start:7px; inset-inline-end:7px; display:grid; place-items:center; width:34px; height:34px; border:0; border-radius:50%; background:var(--night-ink, #363636); color:var(--night-page, white); cursor:pointer; pointer-events:auto; }
    button.recording { background:var(--night-mint, #204f56); }
    button:disabled { opacity:.55; }
    span, .wave { position:absolute; inset:auto 12px 5px; height:32px; }
    span { color:var(--night-good, #204f56); font-size:12px; line-height:32px; }
    .status-only { clip-path:inset(50%); }
    .wave { display:flex; align-items:center; gap:2px; overflow:hidden; }
    .wave i { flex:1; max-width:4px; min-width:1px; height:100%; background:var(--night-mint, #77a79c); border-radius:2px; transition:transform 45ms linear; }
    @media(prefers-reduced-motion:reduce) { .wave i { transition:none; } }
  `],
})
export class SetupDictationComponent {
  readonly voice = input.required<AgentVoice>();
  readonly mine = input(false);
  readonly disabled = input(false);
  readonly toggle = output<void>();
  readonly waveScales = computed(() => this.voice().levels().map(level => 0.08 + Math.sqrt(level) * .92));
}
