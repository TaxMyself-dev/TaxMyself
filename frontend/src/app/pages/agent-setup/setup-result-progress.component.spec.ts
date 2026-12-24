import { TestBed } from '@angular/core/testing';
import { SetupResultProgressComponent } from './setup-result-progress.component';

it('keeps the spinner to the right of the status when a measured result count arrives', () => {
  TestBed.configureTestingModule({imports:[SetupResultProgressComponent]});
  const fixture = TestBed.createComponent(SetupResultProgressComponent);
  fixture.componentRef.setInput('loading', true);
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const status = host.querySelector<HTMLElement>('.progress-status')!;
  const spinner = status.querySelector('.pi-spin');
  expect(status.firstElementChild).toBe(spinner);
  expect(spinner).not.toBeNull();
  expect(getComputedStyle(status).direction).toBe('rtl');
  expect(host.querySelector('progress')?.position).toBe(-1);

  fixture.componentRef.setInput('progress', {completed: 25, total: 50, percent: 50});
  fixture.detectChanges();
  expect(status.firstElementChild).toBe(spinner);
  expect(host.querySelector('progress')?.position).toBe(.5);
  expect(host.querySelector('bdi')?.textContent).toBe('50%');
  fixture.componentRef.setInput('collecting', true);
  fixture.detectChanges();
  expect(status.textContent).toContain('25 מתוך 50 תנועות נקלטו');
});

it('keeps measured progress accurate through completion, dismissal and restart', () => {
  TestBed.configureTestingModule({imports:[SetupResultProgressComponent]});
  const fixture = TestBed.createComponent(SetupResultProgressComponent);
  const host: HTMLElement = fixture.nativeElement;
  fixture.componentRef.setInput('progress', {completed: 50, total: 50, percent: 100});
  fixture.detectChanges();
  expect(host.querySelector('.pi-spin')).not.toBeNull();
  expect(host.querySelector('button')).toBeNull();
  expect(host.querySelector('bdi')).toBeNull();
  expect(host.querySelector('progress')?.position).toBe(-1);

  fixture.componentRef.setInput('progress', {completed: 43, total: 50, percent: 86});
  fixture.componentRef.setInput('finished', true);
  fixture.detectChanges();
  expect(host.hidden).toBeFalse();
  expect(host.querySelector('progress')?.position).toBe(43 / 50);
  expect(statusText(host)).not.toContain('הצגת התוצאות הושלמה');
  expect(statusText(host)).toContain('43 מתוך 50');
  expect(host.querySelector('.pi-spin')).toBeNull();
  const dismiss = host.querySelector<HTMLButtonElement>('.progress-end button')!;
  expect(dismiss.previousElementSibling?.textContent).toBe('86%');
  dismiss.click();
  fixture.detectChanges();
  expect(host.hidden).toBeTrue();

  fixture.componentRef.setInput('finished', false);
  fixture.componentRef.setInput('progress', {completed: 0, total: 50, percent: 0});
  fixture.detectChanges();
  expect(host.hidden).toBeFalse();
  expect(host.querySelector('.pi-spin')).not.toBeNull();

  fixture.componentRef.setInput('finished', true);
  fixture.componentRef.setInput('progress', {completed: 50, total: 50, percent: 100});
  fixture.detectChanges();
  expect(host.hidden).toBeFalse();
  expect(host.querySelector('progress')?.position).toBe(1);
  expect(statusText(host)).toContain('הצגת התוצאות הושלמה');
});

function statusText(host: HTMLElement) { return host.querySelector('.progress-status')?.textContent ?? ''; }
