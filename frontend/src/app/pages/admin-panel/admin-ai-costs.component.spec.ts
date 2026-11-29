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
});
