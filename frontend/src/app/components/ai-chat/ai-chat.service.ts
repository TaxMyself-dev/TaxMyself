import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { MyAgentService } from '../my-agent/my-agent.service';

/** Presentation state only. The existing AI entitlement/rollout remains authoritative. */
@Injectable({providedIn: 'root'})
export class AiChatService {
  private readonly access = inject(MyAgentService);
  readonly owner = computed(() => this.access.onboardingContext());
  private readonly opened = signal(false);
  private readonly maximized = signal(false);
  readonly mounted = signal(false);
  readonly isOpen = computed(() => !!this.owner() && this.opened());
  readonly expanded = computed(() => this.isOpen() && this.maximized());
  private identity: string | null = null;

  constructor() {
    effect(() => {
      const owner = this.owner();
      if (owner !== this.identity) {
        this.identity = owner;
        this.opened.set(false);
        this.maximized.set(false);
        this.mounted.set(false);
      }
    });
  }
  open(): void {
    if (!this.owner()) return;
    this.identity = this.owner();
    this.mounted.set(true);
    this.opened.set(true);
  }
  close(): void { this.opened.set(false); }
  toggleSize(): void { if (this.isOpen()) this.maximized.update(value => !value); }
}
