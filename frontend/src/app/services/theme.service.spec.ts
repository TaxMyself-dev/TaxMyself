import { TestBed } from '@angular/core/testing';
import { externalTheme } from './external-theme';
import { THEME_KEY, ThemeService } from './theme.service';

describe('ThemeService', () => {
  let media: EventTarget & { matches: boolean };
  let original: string | null;
  let rootMode: string | null;
  beforeEach(() => {
    original = localStorage.getItem(THEME_KEY);
    rootMode = document.documentElement.getAttribute('data-theme');
    media = Object.assign(new EventTarget(), { matches: true });
    spyOn(window, 'matchMedia').and.returnValue(media as MediaQueryList);
  });
  afterEach(() => {
    if (original === null) localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, original);
    if (rootMode === null) document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', rootMode);
  });

  it('follows system changes only in automatic mode, persists and restores overrides', () => {
    localStorage.setItem(THEME_KEY, 'invalid');
    const theme = TestBed.inject(ThemeService);
    expect(theme.preference()).toBe('system');
    expect(theme.effective()).toBe('dark');
    expect(theme.color('page').toLowerCase()).toBe('#0d1d21');
    expect(externalTheme('body{}')).toContain('--page:' + theme.color('page'));
    theme.toggle();
    expect(localStorage.getItem(THEME_KEY)).toBe('light');
    expect(externalTheme('body{}')).toBe('');
    media.dispatchEvent(new Event('change'));
    expect(theme.effective()).toBe('light');
    TestBed.resetTestingModule();
    const restored = TestBed.inject(ThemeService);
    expect(restored.effective()).toBe('light');
    restored.select('system');
    expect(restored.effective()).toBe('dark');
    media.matches = false;
    media.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset['theme']).toBe('light');
  });

  it('applies a second tab’s selection and recovers from cleared storage', () => {
    const theme = TestBed.inject(ThemeService);
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY, newValue: 'light' }));
    expect(theme.effective()).toBe('light');
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(theme.preference()).toBe('system');
    expect(theme.effective()).toBe('dark');
  });

  it('keeps working when storage is blocked', () => {
    const read = spyOn(Storage.prototype, 'getItem').and.throwError('unavailable');
    const write = spyOn(Storage.prototype, 'setItem').and.throwError('unavailable');
    const theme = TestBed.inject(ThemeService);
    theme.toggle();
    read.and.callThrough();
    write.and.callThrough();
    expect(theme.preference()).toBe('light');
  });
});
