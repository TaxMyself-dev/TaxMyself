import { signal } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { SetupCollectionService } from '../agent-setup/setup-collection.service';
import { WebinarConnectionsComponent } from './webinar-connections.component';

describe('Webinar connection settings', () => {
  const demo = 'onboarding-demo-licensed-v1';
  const owner = signal<string|null>(demo);
  const start = jasmine.createSpy('start');
  const current = { synthetic:true, businessNumber:'fixture', attempts:[
    {provider:'bank',authorization:'verified',selection:['9423']},
    {provider:'bank',authorization:'canceled',selection:['9412']},
  ], mailboxes:[{provider:'gmail',mailboxKey:'primary',id:'box'}] };
  const row = { id:'AD44', supplier:'KSP', date:'2026-11-23', amount:349, status:'review', candidates:[
    {id:'a', date:'2026-11-23', amount:-349, merchant:'KSP'},
    {id:'b', date:'2026-11-24', amount:-349, merchant:'KSP'},
  ] };
  let http: HttpTestingController;
  const request = (path: string) => http.expectOne(r => r.url.endsWith('/demo-data/onboarding/' + path));
  beforeEach(() => {
    owner.set(demo); start.calls.reset();
    TestBed.configureTestingModule({imports:[WebinarConnectionsComponent], providers:[
      provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      {provide:MyAgentService,useValue:{context:owner}},
      {provide:SetupCollectionService,useValue:{jobs:signal([]),active:signal(false),updateDemoMatches:jasmine.createSpy(),start}},
    ]});
    http=TestBed.inject(HttpTestingController);
  });
  afterEach(()=>http.verify());
  it('renders a verified bank selection and explicitly collects without a real provider', fakeAsync(()=>{
    const f=TestBed.createComponent(WebinarConnectionsComponent);
    f.componentRef.setInput('bank',true);f.detectChanges();request('connections').flush(current);flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('9423');
    expect(f.nativeElement.textContent).not.toContain('9412');
    f.componentInstance.collect();
    expect(start).toHaveBeenCalledOnceWith(demo,true,true,false);
    const navigate=spyOn(TestBed.inject(Router),'navigateByUrl').and.resolveTo(true);
    void f.componentInstance.connect('bank');
    const connection=request('connections');
    expect(connection.request.body).toEqual(jasmine.objectContaining({provider:'bank',origin:'settings',businessNumber:'fixture'}));
    connection.flush({id:'new'});flushMicrotasks();
    expect(navigate).toHaveBeenCalledWith('/agent/demo-connection/new');
  }));
  it('offers Gmail with Outlook disabled before mail connection', fakeAsync(() => {
    const f = TestBed.createComponent(WebinarConnectionsComponent);
    f.detectChanges();
    request('connections').flush({ ...current, mailboxes: [] });
    flushMicrotasks();
    f.detectChanges();
    const buttons = Array.from<HTMLButtonElement>(f.nativeElement.querySelectorAll('button'));
    expect(buttons.find(b => b.textContent.includes('Gmail'))?.disabled).toBeFalse();
    expect(buttons.find(b => b.textContent.includes('Outlook'))?.disabled).toBeTrue();
  }));
  it('matches one of two candidates using the server generation then rereads authoritative results', fakeAsync(()=>{
    const f=TestBed.createComponent(WebinarConnectionsComponent);f.detectChanges();
    request('connections').flush(current);flushMicrotasks();
    request('documents').flush({generation:7,documents:[row]});flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('תיבת Gmail מחוברת');
    expect(f.nativeElement.textContent).not.toContain('Outlook');
    const buttons = Array.from<HTMLButtonElement>(f.nativeElement.querySelectorAll('button'));
    const pick = buttons.find(b=>b.textContent.includes('23.11.2026'));
    expect(pick).toBeDefined();pick!.click();
    const match=request('documents/AD44/match');
    expect(match.request.body).toEqual({generation:7,externalId:'a'});
    match.flush({});flushMicrotasks();request('connections').flush(current);flushMicrotasks();
    request('documents').flush({generation:7,documents:[{...row,status:'matched',matched:'a'}]});flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('שויך לתנועה');
    expect(f.nativeElement.textContent).not.toContain('שיוך לתנועה מ');
  }));
  it('clears old owner data and never follows a stale review response', fakeAsync(()=>{
    const f=TestBed.createComponent(WebinarConnectionsComponent);f.detectChanges();
    request('connections').flush(current);flushMicrotasks();
    const result=request('documents');owner.set('ordinary');f.detectChanges();
    result.flush({generation:7,documents:[row]});flushMicrotasks();f.detectChanges();
    expect(f.componentInstance.review()).toBeNull();expect(f.componentInstance.connections()).toBeNull();
  }));
});
