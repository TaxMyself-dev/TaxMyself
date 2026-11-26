import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { MessageService } from 'primeng/api';
import { AuthService } from './auth.service';
import { DriveDocsService } from './drive-docs.service';
import { DocumentRetryMonitor } from './document-retry-monitor.service';
describe('retry completion monitor',()=>{
 let submission:Subject<any>,responses:Subject<any>,send:jasmine.Spy,add:jasmine.Spy,uid:string,ready:boolean;
 beforeEach(()=>{sessionStorage.removeItem('keepintax.document-retry-monitor.v1');uid='owner';ready=true;submission=new Subject();responses=new Subject();send=jasmine.createSpy().and.callFake(()=>responses);add=jasmine.createSpy();TestBed.configureTestingModule({providers:[{provide:AuthService,useValue:{getCurrentAuthUser:()=>uid?{uid}:null,authReady:()=>ready}},{provide:DriveDocsService,useValue:{retryProcessingStatus:send,retryProcessing:()=>submission}},{provide:MessageService,useValue:{add}}]});});
 afterEach(()=>{TestBed.resetTestingModule();sessionStorage.removeItem('keepintax.document-retry-monitor.v1');});
 it('follows a stable identity through deletion and emits exactly one terminal snackbar',fakeAsync(()=>{
  const m=TestBed.inject(DocumentRetryMonitor);m.follow('business','file',{importId:7},{name:'test.pdf'} as any);m.follow('business','file',{importId:7});expect(send).toHaveBeenCalledTimes(1);
  responses.next([{tracking:{importId:7},outcome:'RUNNING'}]);expect(m.active()).toHaveSize(1);expect(add).not.toHaveBeenCalled();
  responses.next([{tracking:{importId:7},outcome:'NOT_ACCOUNTING'}]);responses.next([{tracking:{importId:7},outcome:'NOT_ACCOUNTING'}]);expect(m.active()).toHaveSize(0);expect(add).toHaveBeenCalledTimes(1);expect(add.calls.mostRecent().args[0].detail).toContain('הוסר אוטומטית');tick(3000);expect(send).toHaveBeenCalledTimes(1);
 }));
 it('retains progress after a network error and reports an eventual failure',fakeAsync(()=>{
  const m=TestBed.inject(DocumentRetryMonitor);m.follow('business','file',{importId:7});responses.error(Error('offline'));expect(m.active()).toHaveSize(1);expect(m.unavailable()).toEqual(['business']);expect(add).not.toHaveBeenCalled();responses=new Subject();tick(3000);responses.next([{tracking:{importId:7},outcome:'FAILED'}]);expect(m.active()).toHaveSize(0);expect(add.calls.mostRecent().args[0].severity).toBe('error');
 }));
 it('never announces a late response from another user',fakeAsync(()=>{
  const m=TestBed.inject(DocumentRetryMonitor);m.follow('business','file',{importId:7});uid='other';responses.next([{tracking:{importId:7},outcome:'COMPLETED'}]);expect(add).not.toHaveBeenCalled();tick(3000);expect(m.active()).toHaveSize(0);
 }));
 it('waits for restored authentication before discarding saved tracking',fakeAsync(()=>{
  sessionStorage.setItem('keepintax.document-retry-monitor.v1',JSON.stringify([{owner:'owner',business:'business',fileId:'file',tracking:{importId:7}}]));ready=false;uid='';const m=TestBed.inject(DocumentRetryMonitor);tick(0);expect(m.active()).toHaveSize(1);expect(send).not.toHaveBeenCalled();ready=true;uid='owner';tick(3000);expect(send).toHaveBeenCalledWith('business',[{importId:7}]);
 }));
 it('keeps the accepted request tracked after its page unsubscribes',fakeAsync(()=>{const m=TestBed.inject(DocumentRetryMonitor),subscription=m.request('business',['file'],[]).subscribe();subscription.unsubscribe();submission.next({results:[{fileId:'file',status:'REQUEUED',tracking:{importId:7}}],retried:1,skipped:0});expect(m.active()).toHaveSize(1);responses.next([{tracking:{importId:7},outcome:'AWAITING_APPROVAL'}]);expect(add.calls.mostRecent().args[0].detail).toContain('ממתין לבדיקה ואישור');}));
 it('reports rejected submission even if its page has gone away',fakeAsync(()=>{const m=TestBed.inject(DocumentRetryMonitor),subscription=m.request('business',['file'],[]).subscribe({error:()=>{}});subscription.unsubscribe();submission.error({status:503});expect(add.calls.mostRecent().args[0].summary).toBe('העיבוד לא חודש');expect(m.active()).toHaveSize(0);}));
 it('does not infer success when the server cannot resolve an identity',fakeAsync(()=>{const m=TestBed.inject(DocumentRetryMonitor);m.follow('business','file',{importId:7});responses.next([{tracking:{importId:7},outcome:'UNAVAILABLE'}]);expect(add.calls.mostRecent().args[0].severity).toBe('warn');expect(add.calls.mostRecent().args[0].detail).toContain('לא ניתן לאמת');}));
});
