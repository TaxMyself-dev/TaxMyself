import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { HttpClient } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { AdminAiCostsComponent } from './admin-ai-costs.component';
describe('AI cost dashboard',()=>{
 let http:{get:jasmine.Spy},component:AdminAiCostsComponent;
 beforeEach(()=>{http={get:jasmine.createSpy().and.returnValue(of({events:[],totals:{}}))};component=new AdminAiCostsComponent(http as any);});
 it('uses shekels and preserves tiny costs and unknown data',()=>{expect(component.money('0.0032')).toContain('0.0032');expect(component.money(null)).toBe('חסר נתון');expect(component.money('1')).toContain('₪');});
 it('defaults to production and resets pagination for changed filters',()=>{component.load(100);component.form.controls.owner.setValue('user-1');component.load();const params=http.get.calls.mostRecent().args[1].params;expect(params.get('environment')).toBe('production');expect(params.get('owner')).toBe('user-1');expect(params.get('offset')).toBe('0');});
 it('ignores an older response after filters change',()=>{const old=new Subject(),current=new Subject();http.get.and.returnValues(old,current);component.load();component.load();current.next({id:'current'});old.next({id:'old'});expect(component.data.id).toBe('current');});
 it('removes stale totals on loading failure',()=>{component.data={total:1};http.get.and.returnValue(throwError(()=>new Error('offline')));component.load();expect(component.data).toBeNull();expect(component.error).toBeTruthy();expect(component.loading).toBeFalse();});
 it('does not average incomplete usage as if it were free',()=>{expect(component.average({events:2,costIls:'1',incomplete:1})).toBe('חסר נתון');expect(component.average({events:2,costIls:'1',incomplete:0})).toContain('0.50');});
 it('paginates reconciliation before refreshing the report',()=>{
   const post=jasmine.createSpy().and.returnValues(of({nextCursor:'next'}),of({nextCursor:null}));
   const instance=new AdminAiCostsComponent({...http,post} as any);instance.sync('soniox-sync');
   expect(post.calls.count()).toBe(2);expect(post.calls.mostRecent().args[1].cursor).toBe('next');expect(instance.operationLoading).toBeFalse();
 });

 it('has explicit All options and no test environment choice',()=>{
   for(const options of [component.features,component.services,component.environments,component.users])expect(options[0]).toEqual({name:'הכול',value:'all'});
   expect(component.environments.some(option=>option.value==='test')).toBeFalse();
 });
 it('omits All dimension filters while sending explicit all-environment scope',()=>{
   component.form.patchValue({owner:'all',feature:'all',service:'all',environment:'all'});component.load();
   const params=http.get.calls.mostRecent().args[1].params;expect(params.has('owner')).toBeFalse();expect(params.has('feature')).toBeFalse();expect(params.has('service')).toBeFalse();expect(params.get('environment')).toBe('all');
 });
 it('loads all named users independently from filtered usage and disambiguates duplicate names',()=>{
   http.get.and.returnValue(of([{id:'a',name:'שמואל הראל',email:'a@example.test'},{id:'b',name:'שמואל הראל',email:'b@example.test'},{id:'c',name:'משתמש בלי שימוש'}]));component.loadUsers();
   expect(http.get.calls.mostRecent().args[0]).toContain('admin/ai-costs/users');expect(component.users.length).toBe(4);expect(component.users[1].name).toBe('שמואל הראל · a@example.test');expect(component.users[3].name).toBe('משתמש בלי שימוש');
   http.get.and.returnValue(of({events:[],totals:{}}));component.form.controls.owner.setValue('c');component.load();expect(http.get.calls.mostRecent().args[1].params.get('owner')).toBe('c');expect(component.users.length).toBe(4);
 });
 it('keeps exact feature and service filters cumulative',()=>{
   component.form.patchValue({feature:'email_intake',service:'document_analysis'});component.load();const params=http.get.calls.mostRecent().args[1].params;expect(params.get('feature')).toBe('email_intake');expect(params.get('service')).toBe('document_analysis');
 });
 it('exposes user-list failure without erasing a loaded report',()=>{
   component.data={events:[],totals:{events:10}};http.get.and.returnValue(throwError(()=>new Error('offline')));component.loadUsers();expect(component.usersError).toBeTruthy();expect(component.usersLoading).toBeFalse();expect(component.data.totals.events).toBe(10);
 });

 it('renders the real searchable user select and chooses by name',async()=>{
   const get=jasmine.createSpy().and.callFake((url:string)=>of(url.endsWith('/users')?[{id:'named-user',name:'שמואל הראל'},{id:'other-user',name:'אדם אחר'}]:{totals:{events:0,incomplete:0,costIls:null},events:[],features:[],users:[],daily:[],bills:[],nextOffset:null}));
   await TestBed.configureTestingModule({imports:[AdminAiCostsComponent,NoopAnimationsModule],providers:[provideRouter([]),{provide:HttpClient,useValue:{get}}]}).compileComponents();
   const fixture=TestBed.createComponent(AdminAiCostsComponent);fixture.detectChanges();await fixture.whenStable();
   try {
     const userSelect=fixture.nativeElement.querySelector('app-input-select');
     expect(userSelect.textContent).toContain('משתמש');
     (userSelect.querySelector('[role="combobox"]') as HTMLElement).click();fixture.detectChanges();await fixture.whenStable();
     const input=document.querySelector('input.p-select-filter') as HTMLInputElement;expect(input).not.toBeNull();
     input.value='שמואל';input.dispatchEvent(new Event('input'));fixture.detectChanges();await fixture.whenStable();
     const options=Array.from(document.querySelectorAll('[role="option"]')) as HTMLElement[];
     expect(options.some(option=>option.textContent.includes('שמואל הראל'))).toBeTrue();expect(options.some(option=>option.textContent.includes('אדם אחר'))).toBeFalse();
     options.find(option=>option.textContent.includes('שמואל הראל')).click();fixture.detectChanges();
     expect(fixture.componentInstance.form.controls.owner.value).toBe('named-user');
   } finally {fixture.destroy();}
 });
 it('labels estimates without hiding missing cost or claiming finalized totals',()=>{
   expect(component.costLabel({costIls:'1',estimatedFx:2})).toContain('משוער');
   expect(component.costLabel({costIls:'1',estimatedFx:0})).not.toContain('משוער');
   expect(component.costLabel({cost_ils:'0.002',estimated_fx:1})).toContain('0.002');
   expect(component.costLabel({costIls:null})).toBe('חסר נתון');
   expect(component.average({events:2,costIls:'1',incomplete:0,estimatedFx:1})).toContain('משוער');
 });
});
