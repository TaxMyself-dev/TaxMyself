import { Component, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { environment } from 'src/environments/environment';

@Component({
  standalone: true,
  template: `
    @if (source) {
      <iframe title="וובינר סוף שנת 2026" [srcdoc]="source" allowfullscreen
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"></iframe>
    } @else {
      <p dir="rtl" role="status">{{ message }}</p>
    }
  `,
  styles: [`
    :host { position: fixed; inset: 0; display: grid; place-items: center; background: var(--night-expense, #0a1028); color: var(--night-page, white); }
    iframe { width: 100%; height: 100dvh; border: 0; }
  `],
})
export class WebinarPage {
  source?: SafeHtml;
  message = 'המצגת נטענת…';

  constructor() {
    const sanitizer = inject(DomSanitizer);
    inject(HttpClient).get<{ html: string }>(environment.apiUrl + 'admin/webinars/2026')
      .pipe(takeUntilDestroyed())
      .subscribe({
        next: ({ html }) => {
          // Only the fixed admin endpoint supplies this document. Keep it in an opaque origin.
          this.source = sanitizer.bypassSecurityTrustHtml(html);
        },
        error: () => { this.message = 'לא ניתן לפתוח את המצגת. בדקו את הרשאות הניהול ורעננו את הדף.'; },
      });
  }
}
