import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { documentLeaveGuard } from './document-leave.guard';

@Component({selector: 'test-document-editor', standalone: true, template: ''})
class EditorStub {
  confirmDocumentDeparture = jasmine.createSpy().and.returnValue(true);
}
@Component({selector: 'test-document-home', standalone: true, template: ''})
class HomeStub {}

describe('document leave route guard', () => {
  it('keeps the editor mounted until the decision resolves and respects cancellation', async () => {
    TestBed.configureTestingModule({providers: [provideRouter([
      {path: 'doc-create', component: EditorStub, canDeactivate: [documentLeaveGuard]},
      {path: 'home', component: HomeStub},
    ])]});
    const harness = await RouterTestingHarness.create();
    const editor = await harness.navigateByUrl('/doc-create', EditorStub);
    const router = TestBed.inject(Router);
    let decide!: (leave: boolean) => void;
    editor.confirmDocumentDeparture.and.callFake(() => new Promise<boolean>(resolve => decide = resolve));
    const navigation = router.navigateByUrl('/home');
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(router.url).toBe('/doc-create');
    decide(false);
    expect(await navigation).toBeFalse();
    expect(router.url).toBe('/doc-create');
    editor.confirmDocumentDeparture.and.returnValue(Promise.resolve(true));
    expect(await router.navigateByUrl('/home')).toBeTrue();
    expect(router.url).toBe('/home');
  });
});
