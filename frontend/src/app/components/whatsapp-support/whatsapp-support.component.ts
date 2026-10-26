import { Component } from '@angular/core';

/** A navigation link only: no account data or authentication token leaves the app. */
@Component({
  selector: 'app-whatsapp-support',
  standalone: true,
  template: `
    <a class="support-link" [href]="supportUrl" target="_blank" rel="noopener noreferrer"
       aria-label="תמיכה בוואטסאפ — פתיחת שיחה בחלון חדש"
       title="פתיחת WhatsApp. יש ללחוץ שליחה כדי להתחיל את השיחה.">
      <i class="pi pi-whatsapp" aria-hidden="true"></i>
      <span>תמיכה בוואטסאפ</span>
    </a>
  `,
  styles: [`
    :host { display: inline-flex; }
    .support-link { display: inline-flex; align-items: center; gap: .4rem; min-height: 44px;
      padding: .4rem .6rem; color: inherit; text-decoration: none; border-radius: 8px;
      white-space: nowrap; font-size: .85rem; }
    .support-link:hover { background: #f0f4f3; }
    .support-link:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    @media (max-width: 600px) { .support-link span { display: none; } .support-link { font-size: 1.2rem; } }
  `],
})
export class WhatsappSupportComponent {
  readonly supportUrl = 'https://wa.me/972553081341?text=' +
    encodeURIComponent('שלום, אני צריך עזרה בתמיכת Keepintax.');
}
