import { DestroyRef, Injectable, inject, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark';
export type ThemePreference = ThemeMode | 'system';
export const THEME_KEY = 'keepintax.theme';

function preference(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

function savedPreference(): ThemePreference {
  try { return preference(localStorage.getItem(THEME_KEY)); }
  catch { return 'system'; }
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly selected = signal<ThemePreference>(savedPreference());
  private readonly mode = signal<ThemeMode>('light');
  readonly preference = this.selected.asReadonly();
  readonly effective = this.mode.asReadonly();
  private readonly media = window.matchMedia?.('(prefers-color-scheme: dark)');
  private readonly onSystemChange = () => this.apply('system');
  private readonly onStorage = (event: StorageEvent) => {
    if (event.key === THEME_KEY || event.key === null) this.apply(preference(event.newValue));
  };

  constructor() {
    this.apply(this.selected());
    window.addEventListener('storage', this.onStorage);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('storage', this.onStorage);
      this.media?.removeEventListener('change', this.onSystemChange);
    });
  }

  select(value: ThemePreference): void {
    this.apply(preference(value));
    try { localStorage.setItem(THEME_KEY, this.selected()); }
    catch { /* Storage may be disabled. Keep this tab's selection in memory. */ }
  }

  toggle(): void {
    this.select(this.mode() === 'dark' ? 'light' : 'dark');
  }

  /** Track the active palette in chart computations. */
  color(key: string): string {
    this.effective();
    return getComputedStyle(document.documentElement).getPropertyValue('--kit-' + key).trim();
  }

  private apply(value: ThemePreference): void {
    this.media?.removeEventListener('change', this.onSystemChange);
    if (value === 'system') this.media?.addEventListener('change', this.onSystemChange);
    const mode = value === 'system' ? (this.media?.matches ? 'dark' : 'light') : value;
    document.documentElement.dataset['theme'] = mode;
    this.selected.set(value);
    this.mode.set(mode);
    const chrome = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (chrome) chrome.content = this.color(mode === 'dark' ? 'page' : 'panel');
  }
}
