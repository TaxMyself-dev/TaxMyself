import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { of } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { GenericService } from '../../services/generic.service';
import { ReferralService } from '../../services/referral.service';
import { RegisterService } from './register.service';
import { RegisterPage } from './register.page';

describe('RegisterPage password visibility', () => {
  const frame = window.frameElement as HTMLElement;
  const original = frame.style.cssText;
  const hydrated = document.documentElement.classList.contains('hydrated');
  let fixture: ComponentFixture<RegisterPage>;
  const signUp = jasmine.createSpy('SignUp');
  beforeAll(() => document.documentElement.classList.add('hydrated'));
  afterAll(() => {
    frame.style.cssText = original;
    if (!hydrated) document.documentElement.classList.remove('hydrated');
  });
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [RegisterPage, NoopAnimationsModule],
      providers: [provideRouter([]), MessageService, providePrimeNG({ theme: { preset: Aura } }),
        { provide: AuthService, useValue: { SignUp: signUp } },
        { provide: RegisterService, useValue: { getCities: () => of([]) } },
        { provide: ReferralService, useValue: {} },
        { provide: GenericService, useValue: { isMobile: () => innerWidth <= 768 } }],
    });
  });

  for (const width of [320, 390, 1366]) for (const company of [false, true]) {
    it('masks and independently toggles ' + (company ? 'company' : 'personal') + ' at ' + width, () => {
      frame.style.cssText = 'display:block!important;width:' + width + 'px!important;height:800px!important';
      expect(innerWidth).toBe(width);
      fixture = TestBed.createComponent(RegisterPage);
      fixture.nativeElement.dir = 'rtl';
      fixture.detectChanges();
      const page = fixture.componentInstance;
      const host: HTMLElement = fixture.nativeElement;
      const switchMode = () => {
        host.querySelector<HTMLInputElement>('p-toggleswitch input')!.click();
        fixture.detectChanges();
      };
      if (company) switchMode();
      expect(page.isCompany()).toBe(company);
      const form = company ? page.companyForm : page.personalForm;
      const fields = ['password', 'confirmPassword'].map(id => host.querySelector<HTMLInputElement>('#' + id)!);
      const types = () => fields.map(field => field.type);
      expect(types()).toEqual(['password', 'password']);
      expect(host.querySelectorAll('.password-toggle button').length).toBe(2);
      const enter = (index: number, value: string) => {
        fields[index].value = value;
        fields[index].dispatchEvent(new Event('input', { bubbles: true }));
        fixture.detectChanges();
      };
      enter(0, 'Abcd1234');
      enter(1, 'Abcd4321');
      expect(form.get('confirmPassword')!.invalid).toBeTrue();
      enter(1, 'Abcd1234');
      expect(form.get('confirmPassword')!.valid).toBeTrue();
      const toggle = (index: number) => {
        const field = fields[index];
        const button = field.parentElement!.querySelector<HTMLButtonElement>('button')!;
        expect(button.type).toBe('button');
        expect(field.autocomplete).toBe('new-password');
        expect(button.getAttribute('aria-label')).toContain(index ? 'אימות סיסמה' : 'סיסמה');
        const viewport = host.querySelector('.content')!.getBoundingClientRect();
        const beforeScroll = button.getBoundingClientRect();
        const fieldBox = field.getBoundingClientRect();
        expect(fieldBox.left).toBeGreaterThanOrEqual(viewport.left - 1);
        expect(fieldBox.right).toBeLessThanOrEqual(viewport.right + 1);
        expect(beforeScroll.left).toBeGreaterThanOrEqual(viewport.left - 1);
        expect(beforeScroll.right).toBeLessThanOrEqual(viewport.right + 1);
        button.scrollIntoView({ block: 'center', behavior: 'instant' });
        const box = button.getBoundingClientRect();
        const input = field.getBoundingClientRect();
        expect(box.width).toBeGreaterThanOrEqual(32);
        expect(box.left).toBeGreaterThanOrEqual(Math.max(0, input.left - 1));
        expect(box.right).toBeLessThanOrEqual(Math.min(innerWidth, input.right + 1));
        expect(box.right - input.left).toBeLessThanOrEqual(parseFloat(getComputedStyle(field).paddingLeft) + 1);
        expect(button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))).toBeTrue();
        button.click();
        fixture.detectChanges();
        expect(button.querySelector(field.type === 'text' ? '.pi-eye-slash' : '.pi-eye')).toBeTruthy();
        expect(field.value).toBe('Abcd1234');
        expect(form.get(field.id)!.value).toBe('Abcd1234');
      };
      toggle(0); expect(types()).toEqual(['text', 'password']);
      toggle(1); expect(types()).toEqual(['text', 'text']);
      toggle(0); expect(types()).toEqual(['password', 'text']);
      toggle(1); expect(types()).toEqual(['password', 'password']);
      toggle(0); page.ionViewWillLeave(); fixture.detectChanges();
      expect(types()).toEqual(['password', 'password']);
      toggle(1); switchMode();
      expect(host.querySelectorAll('input[type=password]').length).toBe(2);
      expect(signUp).not.toHaveBeenCalled();
    });
  }
});
