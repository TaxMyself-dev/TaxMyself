import { Component, effect, ElementRef, HostListener, inject, ViewChild } from '@angular/core';
import { ButtonComponent } from '../button/button.component';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { DevAgentPage } from '../../pages/dev-agent/dev-agent.page';
import { AiChatService } from './ai-chat.service';

@Component({
  selector: 'app-ai-chat', standalone: true,
  imports: [ButtonComponent, DevAgentPage],
  templateUrl: './ai-chat.component.html', styleUrls: ['./ai-chat.component.scss'],
})
export class AiChatComponent {
  readonly state = inject(AiChatService);
  readonly colors = ButtonColor;
  readonly sizes = ButtonSize;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  @ViewChild(DevAgentPage) chat?: DevAgentPage;
  constructor() {
    effect(() => {
      if (this.state.isOpen()) {
        queueMicrotask(() => this.host.nativeElement.querySelector<HTMLTextAreaElement>('textarea')?.focus());
      } else {
        this.chat?.voice.cancel();
      }
    });
  }
  close(): void {
    this.chat?.voice.cancel();
    this.state.close();
    document.querySelector<HTMLButtonElement>('.ai-chat-trigger button')?.focus();
  }
  @HostListener('keydown.escape', ['$event']) escape(event: KeyboardEvent): void {
    event.stopPropagation(); this.close();
  }
}
