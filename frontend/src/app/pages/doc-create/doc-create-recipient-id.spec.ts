import { TestBed } from '@angular/core/testing';
import { FormGroup } from '@angular/forms';
import { InputTextComponent } from 'src/app/components/input-text/input-text.component';
import { DocCreateBuilderService } from './doc-create-builder.service';

describe('document recipient ID', () => {
  const builder = new DocCreateBuilderService();
  const form = () => builder.buildDocCreateForm(['UserDetails']).get('UserDetails') as FormGroup;

  it('shows the checksum error during typing and clears it without blur', () => {
    const fields = form();
    const id = fields.get('recipientId')!;
    const field = builder.getBaseFieldsBySection('UserDetails').find(item => item.value === 'recipientId')!;
    TestBed.configureTestingModule({ imports: [InputTextComponent] });
    const fixture = TestBed.createComponent(InputTextComponent);
    fixture.componentRef.setInput('controlName', field.value);
    fixture.componentRef.setInput('parentForm', fields);
    fixture.componentRef.setInput('errorText', field.errorText);
    fixture.detectChanges();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    const type = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
    };
    expect(id.valid).toBeTrue();
    type('01234567');
    expect(id.invalid).toBeTrue();
    type('012345675');
    expect(id.untouched).toBeTrue();
    expect(id.hasError('israeliId')).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('ספרת ביקורת');
    type('012345674');
    expect(id.valid).toBeTrue();
    expect(id.value).toBe('012345674');
    expect(fixture.nativeElement.textContent).not.toContain('ספרת ביקורת');
    type('');
    expect(id.valid).toBeTrue();
  });

  it('checks prefilled IDs and rejects zeros without making the field mandatory', () => {
    const id = form().get('recipientId')!;
    for (const value of ['000000000', '12345678A', 123456789]) {
      id.setValue(value);
      expect(id.invalid).toBeTrue();
    }
    for (const value of [null, '', 123456782, '123456782']) {
      id.setValue(value);
      expect(id.valid).toBeTrue();
    }
  });
});
