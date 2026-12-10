import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { providePrimeNG } from 'primeng/config';
import { provideRouter } from '@angular/router';
import Aura from '@primeng/themes/aura';
import { EmailPipelineComponent, PipelineReport } from './email-pipeline.component';

describe('staged email settings',()=>{
  let http:HttpTestingController;
  beforeEach(()=>{TestBed.configureTestingModule({imports:[EmailPipelineComponent],providers:[provideHttpClient(),provideHttpClientTesting(),provideRouter([]),provideNoopAnimations(),providePrimeNG({theme:{preset:Aura}})]});http=TestBed.inject(HttpTestingController);});
  afterEach(()=>http.verify());
  function create(){const fixture=TestBed.createComponent(EmailPipelineComponent);fixture.componentRef.setInput('integrationId',17);fixture.detectChanges();http.expectOne(r=>r.url.endsWith('/email-pipeline/capabilities')).flush({available:false});return fixture;}
  const report=(state='PAUSED'):PipelineReport=>({run:{id:'run',state,stageIndex:2,options:{stopAfter:'READ',sources:'attachments',concurrency:2},startedAt:'2026-12-10T08:00:00Z',updatedAt:'2026-12-10T08:01:00Z',expiresAt:'2026-12-11T08:00:00Z'},stages:[],counts:[],events:[],nextCursor:0});
  it('uses shared controls and starts attachments-only with an explicit boundary',()=>{
    const f=create(),c=f.componentInstance;c.available.set(true);c.form.patchValue({fromDate:new Date(2026,9,1),toDate:new Date(2026,11,10),stopAfter:'READ'});c.start();
    const req=http.expectOne(r=>r.method==='POST'&&r.url.endsWith('/email/17/pipeline'));expect(req.request.body).toEqual({fromDate:'2026-10-01',toDate:'2026-12-10',options:{stopAfter:'READ',sources:'attachments',concurrency:2}});req.flush({id:'r'});f.destroy();
  });
  it('does not start a second run while paused',()=>{const f=create(),c=f.componentInstance;c.report.set(report());c.start();http.expectNone(r=>r.method==='POST');f.destroy();});
  it('clearly distinguishes an intentional pause from an active run',()=>{const f=create(),c=f.componentInstance;c.available.set(true);c.report.set(report());f.detectChanges();expect(f.nativeElement.textContent).toContain('הבדיקה הסתיימה בשלב שנבחר');expect(f.nativeElement.textContent).toContain('המשך מאותם נתונים');f.destroy();});
  it('warns about AI costs and atomically saved results',()=>{const f=create();f.componentInstance.available.set(true);f.detectChanges();expect(f.nativeElement.textContent).toContain('בתשלום');expect(f.nativeElement.textContent).toContain('שמירת תשובת AI');f.destroy();});
  it('shows connection loss without claiming the server stopped',fakeAsync(()=>{const f=create(),c=f.componentInstance;c.available.set(true);c.selectRun('run');tick(0);http.expectOne(r=>r.url.endsWith('/email-pipeline/run')).flush({}, {status:503,statusText:'Unavailable'});f.detectChanges();expect(f.nativeElement.textContent).toContain('לא ניתן לקבוע אם הריצה ממשיכה');expect(c.disconnected()).toBeTrue();f.destroy();}));
  it('continues using the chosen later stage on the same run',()=>{const f=create(),c=f.componentInstance;c.report.set(report());c.form.controls.stopAfter.setValue('ATTACHMENTS');c.resume();const req=http.expectOne(r=>r.url.endsWith('/email-pipeline/run/continue'));expect(req.request.body.options.stopAfter).toBe('ATTACHMENTS');req.flush({id:'run'});f.destroy();});
  it('renders original safe failure codes in the report',()=>{const f=create(),c=f.componentInstance;c.available.set(true);c.report.set({...report('FAILED'),events:[{id:1,stage:'QUEUE',itemId:'i',outcome:'FAILED',elapsedMs:50000,waitMs:0,details:{code:'ER_LOCK_WAIT_TIMEOUT'},at:'2026-12-10T08:01:00Z'}]});f.detectChanges();expect(f.nativeElement.textContent).toContain('ER_LOCK_WAIT_TIMEOUT');f.destroy();});
});
