import { Component } from '@angular/core';
import { ButtonComponent } from '../button/button.component';
import { ButtonSize } from '../button/button.enum';
export const whatsappSupportUrl = 'https://wa.me/972552610838?text=' + encodeURIComponent('שלום, אני צריך עזרה בתמיכת Keepintax.');

@Component({
  selector: 'app-whatsapp-support', standalone: true, imports: [ButtonComponent],
  template: `<app-p-button icon="pi pi-whatsapp" buttonText="תמיכה בוואטסאפ — חלון חדש"
    [href]="supportUrl" [iconOnly]="true" variant="text" [buttonSize]="buttonSize" />`,
  host: { title: 'תמיכה בוואטסאפ. יש ללחוץ שליחה כדי להתחיל את השיחה.' },
  styles: [':host { display: inline-flex; }'],
})
export class WhatsappSupportComponent {
  readonly buttonSize = ButtonSize.ICON;
  readonly supportUrl = whatsappSupportUrl;
}
