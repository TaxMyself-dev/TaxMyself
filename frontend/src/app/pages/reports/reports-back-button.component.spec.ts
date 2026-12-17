import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ReportsBackButtonComponent } from './reports-back-button.component';

describe('ReportsBackButtonComponent', () => {
  it('opens the report chooser without relying on a previous history entry', async () => {
    TestBed.configureTestingModule({
      imports: [ReportsBackButtonComponent],
      providers: [provideRouter([{ path: 'reports', children: [] }])],
    });
    const fixture = TestBed.createComponent(ReportsBackButtonComponent);
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(button.textContent).toContain('חזרה לדוחות');
    expect(button.type).toBe('button');
    button.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/reports');
  });
});
