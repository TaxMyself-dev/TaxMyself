import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { providePrimeNG } from 'primeng/config';
import { By } from '@angular/platform-browser';
import { Select } from 'primeng/select';
import { appTheme } from '../../theme-preset';
import { AppearanceSettingsComponent } from './appearance-settings.component';

describe('Device appearance setting', () => {
  it('tracks quick actions and restores system mode through the shared select', async () => {
    TestBed.configureTestingModule({
      imports: [AppearanceSettingsComponent],
      providers: [provideNoopAnimations(), providePrimeNG({ theme: appTheme })],
    });
    const fixture = TestBed.createComponent(AppearanceSettingsComponent);
    const theme = fixture.componentInstance.theme;
    const previous = theme.preference();
    spyOn(Storage.prototype, 'setItem').and.stub();
    theme.select('light');
    fixture.detectChanges();
    theme.toggle();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('כהה');
    const select = fixture.debugElement.query(By.directive(Select)).componentInstance as Select;
    select.show();
    fixture.detectChanges();
    await fixture.whenStable();
    const option = document.querySelector<HTMLElement>('.p-select-option')!;
    expect(option.innerText || option.textContent).toContain('לפי הגדרות המכשיר');
    option.click();
    fixture.detectChanges();
    expect(theme.preference()).toBe('system');
    theme.select(previous);
  });
});
