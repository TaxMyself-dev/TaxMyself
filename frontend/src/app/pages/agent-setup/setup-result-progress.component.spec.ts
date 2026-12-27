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
  expect(status.textContent?.trim()).toBe('');
});
