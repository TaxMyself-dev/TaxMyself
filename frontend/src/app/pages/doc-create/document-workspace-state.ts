import { Injectable } from '@angular/core';

export interface DocumentWorkspaceState {
  schemaVersion: 1;
  businessNumber: string | null;
  docType: string | null;
  draftId?: number;
  draftVersion?: number;
  forms: Record<string, Record<string, any>>;
  lines: any[];
  payments: any[];
  ui: Record<string, any>;
}

/** Tab-local working copy, separate from explicitly saved server drafts. */
@Injectable({ providedIn: 'root' })
export class DocumentWorkspaceStore {
  static readonly prefix = 'tm.documentWorkspace.v1:';
  private memory = new Map<string, string>();

  key(actor: string, owner: string): string {
    return actor && owner ? `${DocumentWorkspaceStore.prefix}${encodeURIComponent(actor)}:${encodeURIComponent(owner)}` : '';
  }

  read(key: string): DocumentWorkspaceState | null {
    if (!key) return null;
    try {
      const raw = this.memory.get(key) ?? sessionStorage.getItem(key);
      if (!raw) return null;
      const value = JSON.parse(raw);
      return value.schemaVersion === 1 && value.forms && Array.isArray(value.lines)
        && Array.isArray(value.payments) ? value : null;
    } catch { return null; }
  }

  write(key: string, state: DocumentWorkspaceState): boolean {
    if (!key) return false;
    const raw = JSON.stringify(state);
    if (this.memory.get(key) === raw) return true;
    this.memory.set(key, raw);
    try { sessionStorage.setItem(key, raw); return true; }
    catch { return false; } // Memory still preserves navigation during this session.
  }

  clear(key: string): void {
    this.memory.delete(key);
    try { sessionStorage.removeItem(key); } catch { /* storage can be unavailable */ }
  }
}
