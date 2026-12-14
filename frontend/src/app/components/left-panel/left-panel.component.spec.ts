import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';

import { LeftPanelComponent } from './left-panel.component';

describe('LeftPanelComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [LeftPanelComponent, NoopAnimationsModule],
      providers: [provideRouter([]), providePrimeNG({ theme: { preset: Aura } })],
    });
  });

  it('styles the body-mounted mobile form and closes it through the X', fakeAsync(() => {
    const fixture = TestBed.createComponent(LeftPanelComponent);
    const closed = jasmine.createSpy('closed');
    fixture.componentInstance.visibleChanged.subscribe(closed);
    fixture.componentRef.setInput('mobileForm', true);
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges(); tick(); fixture.detectChanges();

    const drawer = document.body.querySelector('.mobile-form-drawer') as HTMLElement;
    const close = drawer.querySelector('.mobile-form-close button') as HTMLButtonElement;
    expect(fixture.nativeElement.contains(drawer)).toBeFalse();
    expect(matchMedia('(max-width: 768px)').matches).toBeTrue();
    expect(getComputedStyle(close.closest('.mobile-form-close')!).display).not.toBe('none');
    expect(getComputedStyle(close.closest('.mobile-form-close')!).position).toBe('absolute');
    expect(getComputedStyle(drawer.querySelector('.p-drawer-content')!).paddingInlineStart).toBe('20px');
    closed.calls.reset();
    close.click();
    expect(closed).toHaveBeenCalledOnceWith(false);
    fixture.destroy(); tick();
  }));
});
