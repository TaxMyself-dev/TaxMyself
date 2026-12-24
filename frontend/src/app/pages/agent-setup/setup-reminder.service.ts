import { Injectable, signal } from '@angular/core';

/** Only the owner setup host knows whether banking, mail and introductions are complete. */
@Injectable({ providedIn: 'root' })
export class SetupReminderService {
  readonly owner = signal<string | null>(null);
  readonly unfinishedOwner = signal<string | null>(null);
}
