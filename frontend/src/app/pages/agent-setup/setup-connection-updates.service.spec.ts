import {TestBed,fakeAsync,tick} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {HttpTestingController,provideHttpClientTesting} from '@angular/common/http/testing';
import {SetupConnectionUpdates} from './setup-connection-updates.service';
describe('authenticated banking update transport',()=>{
 let http:HttpTestingController;let service:SetupConnectionUpdates;
 beforeEach(()=>{TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting()]});http=TestBed.inject(HttpTestingController);service=TestBed.inject(SetupConnectionUpdates);});
 afterEach(()=>http.verify());
 const matching=(r:any)=>r.url.endsWith('/connection-updates');
 it('delivers new revisions without waiting for the four-second popup timer',fakeAsync(()=>{
  let updates=0;const sub=service.watch().subscribe(()=>updates++);
  http.expectOne(matching).flush({revision:'one'});expect(updates).toBe(1);tick(0);
  const waiting=http.expectOne(matching);expect(waiting.request.params.get('after')).toBe('one');
  waiting.flush({revision:'two'});expect(updates).toBe(2);sub.unsubscribe();tick(30000);
  http.expectNone(matching);
 }));
 it('does not refresh state for unchanged idle responses and cancels in-flight work',fakeAsync(()=>{
  let updates=0;const sub=service.watch().subscribe(()=>updates++);
  http.expectOne(matching).flush({revision:'same'});tick(0);
  http.expectOne(matching).flush({revision:'same'});expect(updates).toBe(1);tick(0);
  const waiting=http.expectOne(matching);sub.unsubscribe();expect(waiting.cancelled).toBeTrue();
 }));
 it('reconnects after a transient failure and stops on denied access',fakeAsync(()=>{
  const sub=service.watch().subscribe();http.expectOne(matching).flush({}, {status:503,statusText:'Unavailable'});
  tick(1999);http.expectNone(matching);tick(1);
  http.expectOne(matching).flush({}, {status:403,statusText:'Forbidden'});tick(30000);http.expectNone(matching);sub.unsubscribe();
 }));
});
