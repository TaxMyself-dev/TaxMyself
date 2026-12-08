import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { OnboardingDemoProviderComponent } from './onboarding-demo-provider.component';

describe('OnboardingDemoProviderComponent',()=>{
  let component:OnboardingDemoProviderComponent,http:HttpTestingController;
  beforeEach(async()=>{
    await TestBed.configureTestingModule({imports:[OnboardingDemoProviderComponent,HttpClientTestingModule]}).compileComponents();
    component=TestBed.createComponent(OnboardingDemoProviderComponent).componentInstance;
    component.apiRoot='http://localhost:3024/';http=TestBed.inject(HttpTestingController);
  });
  afterEach(()=>http.verify());
  const status=(id:string)=>`http://localhost:3024/demo-data/onboarding/connections/${id}`;
  it('loads status and choices from the server on refresh',async()=>{
    component.attemptId='owned-attempt';const done=component.refresh();
    http.expectOne(status('owned-attempt')).flush({authorization:'started',provider:'bank',selection:[]});
    http.expectOne(status('owned-attempt')+'/choices').flush({sources:[{sourceName:'9421'}]});
    await done;expect(component.state.authorization).toBe('started');expect(component.choices.sources.length).toBe(1);
  });
  it('ignores old responses after switching owner context',async()=>{
    component.attemptId='old';const old=component.refresh();
    const oldStatus=http.expectOne(status('old')),oldChoices=http.expectOne(status('old')+'/choices');
    component.attemptId='new';component.ngOnChanges();
    http.expectOne(status('new')).flush({authorization:'started',selection:[]});
    http.expectOne(status('new')+'/choices').flush({sources:[]});
    oldStatus.flush({authorization:'verified',selection:['old-owner-source']});oldChoices.flush({sources:[{sourceName:'old-owner-source'}]});
    await old;await Promise.resolve();expect(component.selection).toEqual([]);expect(component.state.authorization).toBe('started');
  });
  it('returns only the server-defined origin enum',()=>{
    spyOn(component.returned,'emit');component.state={returnTarget:'https://example.invalid'};component.returnToHost();expect(component.returned.emit).not.toHaveBeenCalled();
    component.state={returnTarget:'settings-connections'};component.returnToHost();expect(component.returned.emit).toHaveBeenCalledWith('settings-connections');
  });
  it('clears prior-owner responses when only the authenticated owner changes',async()=>{
    component.ownerUid='first';component.attemptId='first-attempt';const old=component.refresh();
    const oldStatus=http.expectOne(status('first-attempt')),oldChoices=http.expectOne(status('first-attempt')+'/choices');
    component.ownerUid='second';component.ngOnChanges();
    http.expectOne(status('first-attempt')).flush({}, {status:403,statusText:'Forbidden'});
    http.expectOne(status('first-attempt')+'/choices').flush({}, {status:403,statusText:'Forbidden'});
    oldStatus.flush({authorization:'verified',selection:['private-first-owner']});oldChoices.flush({sources:[{sourceName:'private-first-owner'}]});
    await old;await Promise.resolve();expect(component.state).toBeNull();expect(component.selection).toEqual([]);
  });});
