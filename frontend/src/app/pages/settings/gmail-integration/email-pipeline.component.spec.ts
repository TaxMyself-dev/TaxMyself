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
  function flushLists(){http.match(r=>r.url.endsWith('/pipeline-runs')||r.url.endsWith('/pipeline-comparisons')).forEach(r=>r.flush([]));}
  const report=(state='PAUSED'):PipelineReport=>({run:{id:'run',state,stageIndex:2,options:{stopAfter:'READ',sources:'attachments',concurrency:2},startedAt:'2026-12-10T08:00:00Z',updatedAt:'2026-12-10T08:01:00Z',expiresAt:'2026-12-11T08:00:00Z'},stages:[],counts:[],events:[],nextCursor:0});
  it('uses shared controls and starts attachments-only with an explicit boundary',()=>{
    const f=create(),c=f.componentInstance;c.available.set(true);c.form.patchValue({fromDate:new Date(2026,9,1),toDate:new Date(2026,11,10),stopAfter:'READ'});c.start();
    const req=http.expectOne(r=>r.method==='POST'&&r.url.endsWith('/email/17/pipeline'));expect(req.request.body).toEqual({fromDate:'2026-10-01',toDate:'2026-12-10',options:{stopAfter:'READ',sources:'attachments',concurrency:2}});req.flush({id:'r'});flushLists();f.destroy();
  });
  it('does not start a second run while paused',()=>{const f=create(),c=f.componentInstance;c.report.set(report());c.start();http.expectNone(r=>r.method==='POST');f.destroy();});
  it('clearly distinguishes an intentional pause from an active run',()=>{const f=create(),c=f.componentInstance;c.available.set(true);c.report.set(report());f.detectChanges();expect(f.nativeElement.textContent).toContain('הבדיקה הסתיימה בשלב שנבחר');expect(f.nativeElement.textContent).toContain('אפס נתוני הבדיקה');expect(f.nativeElement.textContent).not.toContain('המשך מאותם נתונים');f.destroy();});
  it('shows elapsed time and dispatch wait without displaying sums across messages', () => {
    const f = create();
    f.componentInstance.available.set(true);
    f.componentInstance.report.set({...report(),stages:[{stage:'READ',firstAt:'',lastAt:'',succeeded:320,failed:0,skipped:0,wallMs:161500,operationMs:489200,waitMs:1113800,dispatchWaitMs:27100}]});
    f.detectChanges();
    const table = f.nativeElement.querySelector('.pipeline-table');
    expect(table.textContent).toContain('המתנה להפעלת העיבוד');
    expect(table.textContent).toContain('161.5');
    expect(table.textContent).toContain('27.1');
    expect(table.textContent).not.toContain('489.2');
    expect(table.textContent).not.toContain('1,113.8');
    f.destroy();
  });
  it('shows separate Gmail provider measurements only for runs that have them', () => {
    const f = create();
    f.componentInstance.available.set(true);
    f.componentInstance.report.set({...report(),readProviderTimings:{accountCheckMs:12500,messageFetchMs:96000}});
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('אימות הרשאה: 12.5');
    expect(f.nativeElement.textContent).toContain('קריאת הודעות: 96.0');
    f.componentInstance.report.set(report());
    f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('זמני ספק בשלב הקריאה');
    f.destroy();
  });
  it('explains link download errors in the event report', () => {
    const f = create();
    f.componentInstance.available.set(true);
    f.componentInstance.report.set({...report(), events: [{
      id:1, stage:'LINKS', itemId:'link', outcome:'FAILED', elapsedMs:45000, waitMs:0, at:'2026-12-10T08:00:00Z',
      details:{code:'LINK_DOWNLOAD_UNAVAILABLE', linkDiagnostic:{stage:'browser_wait',reason:'BROWSER_SLOT_TIMEOUT'}},
    }]});
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('מגבלת הזמן חלפה בהמתנה לדפדפן');
    f.destroy();
  });
  it('shows review-ready documents during a running import', () => {
    const f = create();
    f.componentInstance.available.set(true);
    f.componentInstance.report.set({...report('RUNNING'), readyForReview:3});
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('3 מסמכים מוכנים לאישור');
    f.destroy();
  });
  it('shows host pressure by stage only when a run has runtime samples', () => {
    const f = create();
    f.componentInstance.available.set(true);
    f.componentInstance.report.set({...report(),runtime:[{stage:'READ',samples:3,peakHostCpuPct:84,minHostFreeMiB:670,peakNodeCpuPct:78,peakNodeRssMiB:532,peakNodeDelayMs:75}]});
    f.detectChanges();
    const details = Array.from(f.nativeElement.querySelectorAll('details') as NodeListOf<HTMLDetailsElement>)
      .find(el=>el.textContent.includes('עומס המחשב בזמן הריצה'));
    expect(details?.textContent).toContain('84%');
    expect(details?.textContent).toContain('670 MiB');
    expect(details?.textContent).toContain('75 מ״ש');
    f.componentInstance.report.set(report());
    f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('עומס המחשב בזמן הריצה');
    f.destroy();
  });
  it('warns about AI costs and atomically saved results',()=>{const f=create();f.componentInstance.available.set(true);f.detectChanges();expect(f.nativeElement.textContent).toContain('בתשלום');expect(f.nativeElement.textContent).toContain('שמירת תשובת AI');f.destroy();});
  it('shows connection loss without claiming the server stopped',fakeAsync(()=>{const f=create(),c=f.componentInstance;c.available.set(true);c.selectRun('run');tick(0);http.expectOne(r=>r.url.endsWith('/email-pipeline/run')).flush({}, {status:503,statusText:'Unavailable'});f.detectChanges();expect(f.nativeElement.textContent).toContain('לא ניתן לקבוע אם הריצה ממשיכה');expect(c.disconnected()).toBeTrue();f.destroy();}));
  it('does not reset just by opening the reset dialog and Drive starts unchecked',()=>{const f=create(),c=f.componentInstance;c.report.set(report());c.openReset();expect(c.resetVisible()).toBeTrue();expect(c.resetForm.controls.trashDrive.value).toBeFalse();http.expectNone(r=>r.method==='POST');f.destroy();});
  it('requires a second explicit confirmation and sends only the selected Drive option',()=>{const f=create(),c=f.componentInstance;c.report.set(report());c.reset();http.expectNone(r=>r.method==='POST');c.openReset();c.resetForm.controls.trashDrive.setValue(true);c.reset();const req=http.expectOne(r=>r.url.endsWith('/email-pipeline/run/reset'));expect(req.request.body).toEqual({confirm:true,trashDrive:true});req.flush({id:'run'});flushLists();f.destroy();});
  it('does not alter the chosen next stage when viewing an old reset report',fakeAsync(()=>{const f=create(),c=f.componentInstance;c.form.controls.stopAfter.setValue('READ');c.selectRun('old');tick(0);http.expectOne(r=>r.url.endsWith('/email-pipeline/old')).flush({...report('RESET'),run:{...report('RESET').run,options:{stopAfter:'COMPLETE',sources:'both',concurrency:4}}});expect(c.form.controls.stopAfter.value).toBe('READ');expect(c.form.controls.sources.value).toBe('attachments');expect(c.form.controls.concurrency.value).toBe(2);http.expectNone(r=>r.method==='POST');f.destroy();}));
  it('blocks a reset while the current worker lease is still live',()=>{const f=create(),c=f.componentInstance;c.report.set({...report(),run:{...report().run,leaseActive:true}});c.openReset();expect(c.resetVisible()).toBeFalse();http.expectNone(r=>r.method==='POST');f.destroy();});
  it('shows archived timing and counts in the comparison table after reset',()=>{const f=create(),c=f.componentInstance;c.available.set(true);c.comparisons.set([{...report('RESET'),run:{...report('RESET').run,elapsedMs:12345},counts:[{kind:'message',state:'READ',count:39}]}]);f.detectChanges();const text=f.nativeElement.querySelector('[aria-label="השוואת זמני בדיקות"]').textContent;expect(text).toContain('12.3');expect(text).toContain('39');f.destroy();});
  it('renders original safe failure codes in the report',()=>{const f=create(),c=f.componentInstance;c.available.set(true);c.report.set({...report('FAILED'),events:[{id:1,stage:'QUEUE',itemId:'i',outcome:'FAILED',elapsedMs:50000,waitMs:0,details:{code:'ER_LOCK_WAIT_TIMEOUT'},at:'2026-12-10T08:01:00Z'}]});f.detectChanges();expect(f.nativeElement.textContent).toContain('ER_LOCK_WAIT_TIMEOUT');f.destroy();});
});
