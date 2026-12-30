import { Component, input } from '@angular/core';
import { ProgressSpinnerModule } from 'primeng/progressspinner';

@Component({
  selector: 'app-screen-loader',
  standalone: true,
  imports: [ProgressSpinnerModule],
  host: { role: 'status', dir: 'rtl' },
  template: `
    <img src="assets/logo.svg" alt="KeepinTax" width="48" height="48" />
    <p-progressSpinner [ariaLabel]="label()" [style]="{width: '30px', height: '30px'}" />
  `,
  styles: [`
    :host { display: grid; place-content: center; justify-items: center; gap: 22px; }
    :host(.fullscreen) { position: fixed; inset: 0; background: var(--night-panel, white); }
  `],
})
export class ScreenLoaderComponent {
  readonly label = input('טוען את המסך');
}
