import { Component, effect, ElementRef, HostListener, inject, input, signal, ViewChild } from '@angular/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { ButtonComponent } from '../button/button.component';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { DevAgentPage } from '../../pages/dev-agent/dev-agent.page';
import { AiChatService } from './ai-chat.service';

@Component({
  selector: 'app-ai-chat', standalone: true,
  imports: [ButtonComponent, DevAgentPage, CdkTrapFocus],
  templateUrl: './ai-chat.component.html', styleUrls: ['./ai-chat.component.scss'],
})
export class AiChatComponent {
  readonly mobile = input(false);
  readonly state = inject(AiChatService);
  readonly colors = ButtonColor;
  readonly sizes = ButtonSize;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  @ViewChild(DevAgentPage) chat?: DevAgentPage;
  readonly closing = signal(false);
  private dragPointer: number | null = null;
  private previousFocus: HTMLElement | null = null;
  constructor() {
    effect(() => {
      if (this.state.isOpen()) {
        this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        queueMicrotask(() => {
          if (!this.state.isOpen()) return;
          this.constrainWidth();
          const target = this.mobile() ? '.ai-chat-panel' : 'textarea';
          this.host.nativeElement.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
        });
      } else {
        this.chat?.voice.cancel();
      }
    });
    effect(onCleanup => {
      const viewport = window.visualViewport;
      if (!this.mobile() || !this.state.isOpen() || !viewport) return;

      const style = this.host.nativeElement.style;
      const update = () => {
        style.setProperty('--chat-visible-top', `${viewport.offsetTop}px`);
        style.setProperty('--chat-visible-height', `${viewport.height}px`);
      };
      update();
      viewport.addEventListener('resize', update);
      viewport.addEventListener('scroll', update);
      onCleanup(() => {
        viewport.removeEventListener('resize', update);
        viewport.removeEventListener('scroll', update);
        style.removeProperty('--chat-visible-top');
        style.removeProperty('--chat-visible-height');
      });
    });
  }
  private workspace(): HTMLElement | null { return this.host.nativeElement.closest('.app-workspace'); }
  get maximumWidth(): number { return this.state.maxWidth(this.workspace()?.clientWidth || window.innerWidth); }
  @HostListener('window:resize') constrainWidth(): void {
    if (this.mobile()) return;
    this.state.setWidth(this.state.width(), this.workspace()?.clientWidth || window.innerWidth);
  }
  beginResize(event: PointerEvent): void {
    if (this.state.expanded() || event.button !== 0) return;
    event.preventDefault();
    this.dragPointer = event.pointerId;
    this.state.resizing.set(true);
    const handle = event.currentTarget as HTMLElement;
    handle.focus(); handle.setPointerCapture(event.pointerId);
  }
  resize(event: PointerEvent): void {
    if (this.dragPointer !== event.pointerId || !this.state.resizing()) return;
    const workspace = this.workspace();
    if (workspace) this.state.setWidth(workspace.getBoundingClientRect().right - event.clientX, workspace.clientWidth);
  }
  endResize(event: PointerEvent): void {
    if (this.dragPointer !== event.pointerId) return;
    const handle = event.currentTarget as HTMLElement;
    this.dragPointer = null; this.state.resizing.set(false);
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
  }
  resizeKey(event: KeyboardEvent): void {
    const available = this.workspace()?.clientWidth || window.innerWidth;
    const step = event.shiftKey ? 50 : 20;
    const values: Record<string, number> = {ArrowLeft:this.state.width()+step, ArrowRight:this.state.width()-step, Home:this.state.minWidth, End:this.maximumWidth};
    if (!(event.key in values)) return;
    event.preventDefault(); event.stopPropagation();
    this.state.setWidth(values[event.key], available);
  }
  resetWidth(): void { this.state.setWidth(421, this.workspace()?.clientWidth || window.innerWidth); }
  minimize(): void {
    this.chat?.voice.cancel();
    this.state.close();
    this.restoreFocus();
  }
  async close(): Promise<void> {
    if(this.closing())return;this.closing.set(true);
    try {if(this.chat && !(await this.chat.endConversation()))return;this.state.finish();this.restoreFocus();}
    finally{this.closing.set(false);}
  }
  private restoreFocus(): void {
    queueMicrotask(() => {
      const previous = this.previousFocus;
      const selector = this.mobile() ? '.mobile-top-nav-actions button' : '.ai-chat-trigger button';
      const fallback = document.querySelector<HTMLButtonElement>(selector);
      const target = previous?.isConnected && previous !== document.body ? previous : fallback;
      target?.focus({ preventScroll: true });
    });
  }
  @HostListener('keydown.escape', ['$event']) escape(event: KeyboardEvent): void {
    event.stopPropagation(); this.minimize();
  }
}
