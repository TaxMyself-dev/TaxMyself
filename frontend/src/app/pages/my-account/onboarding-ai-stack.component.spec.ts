import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { OnboardingAiStackComponent, OnboardingStackDocument } from './onboarding-ai-stack.component';

describe('OnboardingAiStackComponent', () => {
  let fixture: ComponentFixture<OnboardingAiStackComponent>;
  let component: OnboardingAiStackComponent;
  let root: HTMLElement;
  let wasHydrated: boolean;
  afterEach(() => {
    if (!wasHydrated) document.documentElement.classList.remove('hydrated');
  });

  const doc = (key: string, state: OnboardingStackDocument['state'] = 'processing',
      stage: OnboardingStackDocument['stage'] = 'queued'): OnboardingStackDocument =>
    ({ key, name: 'דפוס אביב ' + key, amount: 590, currency: 'ILS', state, stage });

  function render(inputs: Record<string, unknown>) {
    for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
  }

  beforeEach(() => {
    wasHydrated = document.documentElement.classList.contains('hydrated');
    document.documentElement.classList.add('hydrated');
    TestBed.configureTestingModule({
      imports: [OnboardingAiStackComponent],
      providers: [provideRouter([]), provideNoopAnimations()],
    });
    fixture = TestBed.createComponent(OnboardingAiStackComponent);
    component = fixture.componentInstance;
    root = fixture.nativeElement;
    render({runKey: 'owner:business:1', scanning: true});
  });

  it('shows loading separately from zero and displays concurrent activity for 100 unique documents', () => {
    expect(root.querySelector('footer b').textContent).toBe('—');
    const docs = Array.from({length: 100}, (_, i) => i < 83 ? doc(String(i), 'matched') :
      i < 88 ? doc(String(i), 'attention') : doc(String(i), 'processing', i < 96 ? 'analyzing' : 'matching'));
    render({documents: [...docs, docs[0]]});
    expect(Array.from(root.querySelectorAll('footer b'), el => el.textContent)).toEqual(['100', '12', '83', '0', '0', '5']);
    expect(root.querySelectorAll('.active').length).toBe(3);
    expect(root.querySelector('.track').textContent).toMatch(/AI\s*· 8/);
    expect(root.querySelector('.track').textContent).toMatch(/התאמה\s*· 4/);
    expect(root.querySelector('.party')).toBeNull();
  });

  it('samples new matches only, coalesces polls during a burst and never replays after return', fakeAsync(() => {
    const first = doc('a', 'matched'), second = doc('b', 'matched'), third = doc('c', 'matched');
    render({documents: []});
    render({documents: [first]});
    expect(root.querySelector('.party.single')).not.toBeNull();
    render({documents: [first, second]});
    render({documents: [first, second, third]});
    expect(component.celebration().count).toBe(1);
    expect(component.stats().matched.length).toBe(3);
    tick(2750);
    fixture.detectChanges();
    expect(root.querySelector('.group').textContent).toContain('+2');
    tick(2750);
    render({documents: [first, second, third]});
    expect(component.celebration()).toBeNull();
    render({runKey: 'other', documents: [first, second]});
    expect(component.celebration()).toBeNull();
    render({documents: [third]});
    expect(component.celebration()).not.toBeNull();
    render({runKey: 'owner:business:1', documents: null});
    expect(root.textContent).not.toContain('דפוס אביב');
    render({documents: [first, second, third]});
    expect(component.celebration()).toBeNull();
  }));

  it('interrupts animation on terminal status and waits for persisted classifications before success', fakeAsync(() => {
    render({documents: [], saving: true});
    render({documents: [doc('a', 'matched'), doc('b', 'attention'), doc('c', 'unmatched'), doc('d', 'suggested')]});
    render({state: 'complete', scanning: false});
    expect(component.celebration()).toBeNull();
    expect(root.textContent).not.toContain('בהצלחה');
    expect(root.textContent).toContain('סיווגי התנועות');
    expect(root.querySelector('button')).toBeNull();
    render({saving: false});
    expect(root.textContent).toContain('הסריקה הסתיימה בהצלחה');
    expect(Array.from(root.querySelectorAll('footer b'), el => el.textContent)).toEqual(['4', '0', '1', '1', '1', '1']);
    expect(root.textContent).not.toContain('מסמכים לבדיקה');
    const dismiss = jasmine.createSpy();
    component.dismiss.subscribe(dismiss);
    const buttons = root.querySelectorAll('button');
    expect(buttons.length).toBe(1);
    expect(buttons[0].getAttribute('aria-label')).toBe('סגירת פאנל הסריקה');
    expect(buttons[0].querySelector('.pi-times')).not.toBeNull();
    for (const width of [288, 1100]) {
      root.style.width = width + 'px';
      const footer = root.querySelector('footer');
      expect(footer.scrollWidth).toBeLessThanOrEqual(footer.clientWidth + 1);
      const close = buttons[0].getBoundingClientRect();
      const panel = root.querySelector('section').getBoundingClientRect();
      expect(close.left).toBeGreaterThanOrEqual(panel.left);
      expect(close.right).toBeLessThanOrEqual(panel.right);
      expect(close.top).toBeGreaterThanOrEqual(panel.top);
    }
    buttons[0].click();
    expect(dismiss).toHaveBeenCalledTimes(1);
  }));

  it('does not imply continued work on pause or failure and offers permitted recovery only', () => {
    render({documents: [doc('a', 'processing', 'analyzing')], state: 'paused'});
    expect(root.querySelector('.active, .laser, button')).toBeNull();
    render({state: 'failed', canRetry: true, message: 'החיבור למייל נקטע'});
    expect(root.textContent).toContain('החיבור למייל נקטע');
    const retry = jasmine.createSpy();
    component.retry.subscribe(retry);
    const dismiss = jasmine.createSpy();
    component.dismiss.subscribe(dismiss);
    const buttons = Array.from(root.querySelectorAll('button'));
    buttons.find(b => b.getAttribute('aria-label') === 'סגירת פאנל הסריקה')!.click();
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
    buttons.find(b => b.textContent.includes('ניסיון נוסף'))!.click();
    expect(retry).toHaveBeenCalledTimes(1);
    render({state: 'complete', documents: []});
    expect(root.textContent).toContain('לא נמצאו מסמכים');
    expect(root.querySelectorAll('button').length).toBe(1);
  });

  it('keeps long filenames inside the mobile and desktop ticket', () => {
    root.style.cssText = 'display:block; position:absolute; top:0; right:0; visibility:visible;';
    render({documents: [doc('a'.repeat(140), 'processing', 'analyzing')]});
    for (const width of [320, 1024]) {
      root.style.width = width + 'px';
      const ticket = root.querySelector('.ticket') as HTMLElement;
      const stage = root.querySelector('.stage').getBoundingClientRect();
      const heading = root.querySelector('h2').getBoundingClientRect();
      expect(ticket.clientWidth).toBeGreaterThan(0);
      expect(ticket.scrollWidth).toBeLessThanOrEqual(ticket.clientWidth + 1);
      if (width === 320) expect(stage.top).toBeGreaterThan(heading.bottom);
      else expect(stage.right).toBeLessThanOrEqual(heading.left);
    }
  });
});
