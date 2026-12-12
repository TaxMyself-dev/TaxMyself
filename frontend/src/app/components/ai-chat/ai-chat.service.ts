import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { MyAgentService } from '../my-agent/my-agent.service';
import { AiChatWarmupService } from './ai-chat-warmup.service';

/** Panel state and entry warmup. Existing AI entitlement/rollout remains authoritative. */
@Injectable({providedIn: 'root'})
export class AiChatService {
  private readonly access = inject(MyAgentService);
  private readonly warmup = inject(AiChatWarmupService);
  readonly owner = computed(() => this.access.onboardingContext());
  private readonly opened = signal(false);
  private readonly maximized = signal(false);
  readonly mounted = signal(false);
  readonly requestedConversation = signal<{id:string;version:number}|null>(null);
  openConversation(id:string):void {this.requestedConversation.set({id,version:Date.now()});this.open();}
  finish():void {this.close();this.mounted.set(false);this.maximized.set(false);this.requestedConversation.set(null);}
  readonly width = signal(421);
  readonly resizing = signal(false);
  readonly minWidth = 320;
  readonly isOpen = computed(() => !!this.owner() && this.opened());
  readonly expanded = computed(() => this.isOpen() && this.maximized());
  private identity: string | null = null;

  constructor() {
    effect(() => {
      const owner = this.owner();
      this.warmup.prepare(owner);
      if (owner !== this.identity) {
        this.identity = owner;
        this.requestedConversation.set(null);
        this.opened.set(false);
        this.maximized.set(false);
        this.mounted.set(false);
        this.width.set(421);
        this.resizing.set(false);
      }
    });
  }
  open(): void {
    if (!this.owner()) return;
    this.identity = this.owner();
    this.mounted.set(true);
    this.opened.set(true);
  }
  maxWidth(available: number): number { return Math.max(this.minWidth, available - 320); }
  setWidth(value: number, available: number): void {
    if (!Number.isFinite(value) || !Number.isFinite(available)) return;
    this.width.set(Math.round(Math.max(this.minWidth, Math.min(this.maxWidth(available), value))));
  }
  close(): void { this.resizing.set(false); this.opened.set(false); }
  toggleSize(): void { if (this.isOpen()) { this.resizing.set(false); this.maximized.update(value => !value); } }
}
