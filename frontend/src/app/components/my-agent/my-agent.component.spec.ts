import { By } from '@angular/platform-browser';
import { InputSelectComponent } from '../input-select/input-select.component';
import { signal } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { BusinessType } from '../../shared/enums';
import { MyAgentComponent } from './my-agent.component';
import { MyAgentService } from './my-agent.service';

const profile = (businessNumber = '111') => ({
  businessNumber,
  version: { person: 1, business: 2 },
  approvedSummary: 'סיכום ' + businessNumber,
  businessNotes: ['פרט ' + businessNumber],
  businesses: [
    { name: 'סטודיו נועה', number: '111', type: BusinessType.LICENSED },
    { name: 'קורסים', number: '222', type: BusinessType.EXEMPT },
  ],
  answers: {
    activity: 'צילום',
    workplace: 'office',
    vehicle: 'no',
    vehicleUse: '',
    materials: 'no',
    materialDetails: '',
    employees: 'no',
    businessStory: '',
    paidPremises: 'yes',
    businessTravelAbroad: 'no',
    subcontractors: 'no',
    imports: 'no',
    deductedExpenses: 'no',
  },
});
describe('Agent profile in settings', () => {
  const owner = signal<string | null>('owner');
  function setup() {
    owner.set('owner');
    TestBed.configureTestingModule({
      imports: [MyAgentComponent],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MyAgentService, useValue: { context: owner, setupOwnerContext: owner } },
      ],
    });
    const f = TestBed.createComponent(MyAgentComponent),
      c = f.componentInstance,
      http = TestBed.inject(HttpTestingController);
    f.detectChanges();
    const req = (suffix = '') => http.expectOne((r) => r.url.endsWith('api/agent-setup' + suffix));
    req().flush(profile());
    flushMicrotasks();
    f.detectChanges();
    return { f, c, req, http };
  }
  afterEach(() => TestBed.inject(HttpTestingController).verify());
  it('renders the app selector, read-only summary and questions without the old inbox', fakeAsync(() => {
    const { f, c, req } = setup(),
      el = f.nativeElement;
    expect(el.querySelector('app-input-select')).toBeTruthy();
    expect(el.textContent).toContain('עוסק מורשה');
    expect(el.textContent).toContain('סיכום 111');
    expect(el.textContent).not.toContain('הודעות מהסוכן');
    expect(el.querySelector('.summary textarea')).toBeNull();
    const selector = f.debugElement.query(By.directive(InputSelectComponent));
    selector.componentInstance.onChange({ value: '222' });
    const request = req();
    expect(request.request.params.get('businessNumber')).toBe('222');
    request.flush(profile('222'));
    flushMicrotasks();
    f.detectChanges();
    expect(el.textContent).toContain('עוסק פטור');
    expect(el.textContent).not.toContain('פרט 111');
    f.destroy();
  }));
  it('previews a business note and sends only the signed token on confirmation', fakeAsync(() => {
    const { c, f, req } = setup();
    c.editNote(-1);
    f.detectChanges();
    expect(document.querySelector('textarea[placeholder="מה תרצה לעדכן או לשנות?"]')).toBeTruthy();
    c.note.setValue('  סטודיו חדש  ');
    c.preview();
    const preview = req('/understanding');
    expect(preview.request.body).toEqual({
      businessNumber: '111',
      version: profile().version,
      answers: jasmine.objectContaining(profile().answers),
      businessNotes: ['סטודיו חדש', 'פרט 111'],
    });
    preview.flush({
      output: { status: 'ready', summary: 'חדש', facts: [], issues: [] },
      pendingNotes: ['סטודיו חדש'],
      continuation: 'signed',
    });
    flushMicrotasks();
    f.detectChanges();
    expect(document.querySelector('.business-review .summary + .pending-notes')?.textContent).toContain('סטודיו חדש');
    expect(document.querySelector('.pending-notes')?.textContent).not.toContain('פרט 111');
    const correction = 'אני גר בירושלים ויש לי שני ילדים';
    c.preview(false, correction);
    const reply = req('/understanding');
    expect(reply.request.body).toEqual({ businessNumber: '111', version: profile().version,
      continuation: 'signed', reply: correction });
    reply.flush({ output: { status: 'ready', summary: 'חדש', facts: [], issues: [] },
      pendingNotes: [correction, 'סטודיו חדש'], continuation: 'corrected' });
    flushMicrotasks();
    f.detectChanges();
    expect(document.querySelector('.pending-notes')?.textContent).toContain(correction);
    expect(document.querySelector('.business-review .summary')?.textContent).not.toContain(correction);
    expect(c.profile().businessNotes).toEqual(['פרט 111']);
    expect(c.profile().approvedSummary).toBe('סיכום 111');
    c.accept();
    const accept = req('/understanding/accept');
    expect(accept.request.body).toEqual({ businessNumber: '111', continuation: 'corrected' });
    accept.flush({ ...profile(), approvedSummary: 'חדש', businessNotes: [correction, 'סטודיו חדש', 'פרט 111'] });
    flushMicrotasks();
    expect(c.profile().approvedSummary).toBe('חדש');
    expect(c.profile().businessNotes[0]).toBe(correction);
    expect(c.noteIndex).toBeNull();
    f.destroy();
  }));
  it('requires dependent details and discards stale results on owner change', fakeAsync(() => {
    const { c, f, req } = setup();
    c.edit(c.visible(profile().answers).find((q) => q.key === 'vehicle'));
    c.values.controls.vehicle.setValue('yes');
    expect(c.fields().length).toBe(2);
    c.preview();
    expect(c.error()).toBeTruthy();
    c.values.controls.vehicleUse.setValue('mixed');
    c.preview();
    const request = req('/understanding');
    expect(request.request.body.answers.vehicleUse).toBe('mixed');
    owner.set(null);
    f.detectChanges();
    request.flush({ continuation: 'stale', output: { status: 'ready' } });
    flushMicrotasks();
    expect(c.profile()).toBeNull();
    expect(c.review()).toBeNull();
    f.destroy();
  }));
  it('previews removal without overwriting the approved record on cancel', fakeAsync(() => {
    const { c, f, req } = setup();
    c.editNote(0);
    c.preview(true);
    const request = req('/understanding');
    expect(request.request.body.businessNotes).toEqual([]);
    request.flush({ output: { status: 'clarification_needed' }, continuation: 'signed' });
    flushMicrotasks();
    c.preview(false, 'עדכון');
    const reply = req('/understanding');
    expect(reply.request.body).toEqual({businessNumber:'111',version:profile().version,continuation:'signed',reply:'עדכון'});
    reply.flush({output:{status:'ready'},continuation:'updated'});
    flushMicrotasks();
    c.cancel();
    expect(c.profile().businessNotes).toEqual(['פרט 111']);
    f.destroy();
  }));
});
