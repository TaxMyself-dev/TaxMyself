import { TestBed } from '@angular/core/testing';
import { SetupEntryComponent } from '../../pages/agent-setup/setup-entry.component';
import { ScreenLoaderComponent } from './screen-loader.component';

describe('Screen loader', () => {
  it('centers the original logo and ring on the entry screen', () => {
    const fixture = TestBed.createComponent(SetupEntryComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement.querySelector('app-screen-loader');
    const logo = root.querySelector('img');
    expect(root.getAttribute('role')).toBe('status');
    expect(getComputedStyle(root).position).toBe('fixed');
    expect(getComputedStyle(root).gap).toBe('22px');
    expect(logo.getAttribute('src')).toBe('assets/logo.svg');
    expect([logo.width, logo.height]).toEqual([48, 48]);
    const ring = root.querySelector('[role="progressbar"]');
    expect(ring.getAttribute('aria-label')).toBe('טעינת פרטי העסק');
    expect(getComputedStyle(ring).width).toBe('30px');
  });

  it('stays in the page layout unless a fullscreen overlay is requested', () => {
    const fixture = TestBed.createComponent(ScreenLoaderComponent);
    fixture.detectChanges();
    expect(getComputedStyle(fixture.nativeElement).position).not.toBe('fixed');
  });
});
