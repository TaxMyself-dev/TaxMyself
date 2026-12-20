import { Component } from '@angular/core';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';

@Component({
  standalone: true,
  selector: 'app-reports-back-button',
  imports: [ButtonComponent],
  template: `
    <app-p-button link="/reports" buttonText="חזרה לדוחות"
      icon="pi pi-arrow-right" variant="text"
      [buttonSize]="size" [buttonColor]="color" />
  `,
  styles: [`
    :host {
      display: flex;
      align-self: stretch;
      direction: rtl;
      margin-block: 8px;
    }
    @media print { :host { display: none; } }
  `],
})
export class ReportsBackButtonComponent {
  readonly size = ButtonSize.AUTO;
  readonly color = ButtonColor.TRANSPARET;
}
