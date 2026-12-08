import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { FormControl, FormGroup } from '@angular/forms';

import { InputTextComponent } from './input-text.component';

describe('InputTextComponent', () => {
  let component: InputTextComponent;
  let fixture: ComponentFixture<InputTextComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      imports: [InputTextComponent]
    }).compileComponents();

    fixture = TestBed.createComponent(InputTextComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }));

  it('allows a bound numeric field to specify decimal increments', () => {
    fixture.componentRef.setInput('parentForm', new FormGroup({ amount: new FormControl(100.03) }));
    fixture.componentRef.setInput('controlName', 'amount');
    fixture.componentRef.setInput('type', 'number');
    fixture.componentRef.setInput('step', 0.01);
    fixture.detectChanges();

    const field: HTMLInputElement = fixture.nativeElement.querySelector('#amount');
    expect(field.step).toBe('0.01');
    expect(field.value).toBe('100.03');
    expect(field.validity.stepMismatch).toBeFalse();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
