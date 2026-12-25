import { Component, DestroyRef, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { environment } from 'src/environments/environment';

@Component({
  standalone: true,
  template: `
    @if (source) {
      <iframe title="וובינר סוף שנת 2026" [src]="source" allowfullscreen
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"></iframe>
    } @else {
      <p dir="rtl" role="status">{{ message }}</p>
    }
  `,
  styles: [`
    :host { position: fixed; inset: 0; display: grid; place-items: center; background: #0a1028; color: white; }
    iframe { width: 100%; height: 100dvh; border: 0; }
  `],
})
export class WebinarPage {
  source?: SafeResourceUrl;
  message = 'המצגת נטענת…';

  constructor() {
    const destroy = inject(DestroyRef);
    const sanitizer = inject(DomSanitizer);
    inject(HttpClient).get<{ html: string }>(environment.apiUrl + 'admin/webinars/2026')
      .pipe(takeUntilDestroyed())
      .subscribe({
        next: ({ html }) => {
          // Only the fixed admin endpoint supplies this document. Keep it in an opaque origin.
          const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
          destroy.onDestroy(() => URL.revokeObjectURL(url));
          this.source = sanitizer.bypassSecurityTrustResourceUrl(url);
        },
        error: () => { this.message = 'לא ניתן לפתוח את המצגת. בדקו את הרשאות הניהול ורעננו את הדף.'; },
      });
  }
}
