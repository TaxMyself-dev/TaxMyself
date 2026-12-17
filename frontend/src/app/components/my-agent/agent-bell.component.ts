import { Component, OnDestroy, OnInit, inject, signal, effect, ElementRef, HostListener } from '@angular/core';
import { Router } from '@angular/router';
import { ButtonComponent } from '../button/button.component';
import { ButtonSize } from '../button/button.enum';
import { AgentNotice, MyAgentService } from './my-agent.service';
@Component({selector:'app-agent-bell',standalone:true,imports:[ButtonComponent],template:`
  @if (visible()) {
    <button type="button" class="bell-trigger" [attr.aria-label]="'התראות מהסוכן: '+api.unread()+' שלא נקראו'"
      [attr.aria-expanded]="expanded()" (click)="toggle()">
      <i class="pi pi-bell" aria-hidden="true"></i>
      @if (api.unread()) { <span class="badge">{{ api.unread() > 99 ? '99+' : api.unread() }}</span> }
    </button>
    @if (expanded()) {
      <div class="notices" dir="rtl" aria-label="התראות מהסוכן" (scroll)="onScroll($event)">
        <strong>הודעות מהסוכן</strong>
        @for (notice of notices(); track notice.id) {
          <button type="button" (click)="open(notice)">
            <b>{{ notice.state === 'waiting' ? 'הסוכן מחכה לתשובה שלך' : notice.state === 'classified' ? 'התנועה סווגה' : 'נדרשת בדיקה' }}</b>
            <small>{{ notice.display.merchant }}</small>
          </button>
        }
        @if (loading()) {
          <p role="status">טוען התראות…</p>
        } @else if (loadError()) {
          <p role="status">טעינת ההתראות נכשלה.</p>
        } @else if (!notices().length) {
          <p>אין התראות שלא נקראו.</p>
        }
        @if (nextCursor() || loadError()) {
          <app-p-button [buttonText]="loadError() ? 'נסה שוב' : 'טען עוד התראות'" variant="text"
            [buttonSize]="buttonSize" [disabled]="loading()" (onButtonClicked)="loadNextPage()" />
        }
        <button type="button" (click)="open()">לסוכן שלי</button>
      </div>
    }
  }
 `,styles:[`:host{position:relative;display:inline-flex}button{position:relative;border:0;background:white;color:#363636;min-width:44px;min-height:44px;cursor:pointer;font:inherit;font-size:20px}button:focus-visible{outline:2px solid #267d78;outline-offset:2px}.badge{position:absolute;top:0;right:0;left:auto;background:#267d78;color:white;border-radius:12px;font:12px Arial;padding:2px 5px}.bell-trigger>.pi{font-size:24px}.notices{position:absolute;top:48px;inset-inline-end:0;z-index:1000;width:min(320px,85vw);background:white;border:1px solid #ddd;border-radius:12px;padding:16px;box-shadow:0 4px 16px #0002}.notices button{display:block;text-align:right;width:100%;font-size:14px;border-bottom:1px solid #eee;padding:12px 0}.notices small{display:block;margin-top:5px}.notices button{border-radius:8px;padding:12px 10px}.notices button:hover,.notices button:focus-visible{background:#e9edec;color:#202020}
  .notices {
    box-sizing: border-box;
    max-height: min(20rem, calc(100vh - 6rem));
    max-height: min(20rem, calc(100dvh - 6rem));
    overflow-y: auto;
    overscroll-behavior-y: contain;
  }
 `]})
export class AgentBellComponent implements OnInit, OnDestroy {
  readonly api = inject(MyAgentService);
  readonly visible = signal(false);
  readonly expanded = signal(false);
  readonly notices = signal<AgentNotice[]>([]);
  readonly loading = signal(false);
  readonly loadError = signal(false);
  readonly nextCursor = signal<string | null>(null);
  readonly buttonSize = ButtonSize.AUTO;

  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  private timer?: ReturnType<typeof setInterval>;
  private destroyed = false;

  constructor() {
    effect(() => {
      this.api.context();
      this.visible.set(false);
      this.expanded.set(false);
      this.notices.set([]);
      this.nextCursor.set(null);
      this.loadError.set(false);
    });
  }

  @HostListener('document:click', ['$event'])
  @HostListener('document:focusin', ['$event'])
  outside(event: Event): void {
    if (!this.host.nativeElement.contains(event.target as Node)) this.expanded.set(false);
  }

  @HostListener('document:keydown.escape')
  escape(): void {
    this.expanded.set(false);
  }

  ngOnInit(): void {
    void this.fetchPage();
    this.timer = setInterval(() => {
      if (!this.expanded()) void this.fetchPage();
    }, 30000);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    clearInterval(this.timer);
  }

  toggle(): void {
    this.expanded.update(open => !open);
    if (this.expanded()) void this.fetchPage();
  }

  onScroll(event: Event): void {
    const panel = event.target as HTMLElement;
    if (!this.loadError() && this.nextCursor() && panel.scrollHeight - panel.scrollTop - panel.clientHeight <= 80) {
      this.loadNextPage();
    }
  }

  loadNextPage(): void {
    void this.fetchPage(this.nextCursor() ?? undefined);
  }

  private async fetchPage(before?: string): Promise<void> {
    const owner = this.api.context();
    if (!owner || this.loading()) return;

    this.loading.set(true);
    this.loadError.set(false);
    if (!before) this.nextCursor.set(null);
    try {
      const page = await this.api.inbox(before, true);
      if (this.destroyed || owner !== this.api.context()) return;
      if (before) {
        this.notices.update(current => {
          const known = new Set(current.map(notice => notice.id));
          return [...current, ...page.items.filter(notice => !known.has(notice.id))];
        });
      } else {
        this.notices.set(page.items);
      }
      this.nextCursor.set(page.hasMore ? page.nextCursor : null);
      this.visible.set(true);
    } catch {
      if (!this.destroyed && owner === this.api.context()) this.loadError.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  open(notice?: AgentNotice): void {
    this.expanded.set(false);
    void this.router.navigate(['/settings'], {
      queryParams: { section: 'agent', ...(notice ? { notice: notice.id } : {}) },
    });
  }
}
