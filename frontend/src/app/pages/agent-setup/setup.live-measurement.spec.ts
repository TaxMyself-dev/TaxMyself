// Opt-in live diagnostic only. No session argument => no registered test/no paid calls.
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter, Router } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { EMPTY, of, map, tap } from 'rxjs';
import { SetupComponent } from './setup.component';
import { SetupConnectionUpdates } from './setup-connection-updates.service';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { StartupService } from '../../services/startup.service';
import { IntegrationsService } from '../../services/integrations.service';
const session=(window as any).__karma__?.config?.args?.find((arg:any)=>arg?.classificationMeasurement===true);
if(session) describe('explicit real-model DEV persistence/live component measurement',()=>{
  it('records actual commit/display/completion without injecting model or HTTP response delays',async()=>{
    const request=async(route:string,body?:unknown)=>{
      const response=await fetch(session.url+route,{method:body===undefined?'GET':'POST',headers:{'x-measurement-key':session.key,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
      if(!response.ok)throw Error('PRIVATE_MEASUREMENT_HTTP_'+response.status);return response.json();
    };
    const meta=await request('/session'), selected=new Set<number>(meta.selectedIds);
    const routeReadErrors: string[]=[];
    await request('/result?businessNumber='+encodeURIComponent(meta.state.businessNumber));
    TestBed.overrideProvider(SetupConnectionUpdates,{useValue:{watch:()=>EMPTY}});
    TestBed.configureTestingModule({imports:[SetupComponent],providers:[
      provideHttpClient(withInterceptors([(req,next)=>{
        const result=req.url.endsWith('/api/agent-automation/onboarding/result');
        const setup=req.url.endsWith('/api/agent-setup');
        if(!result&&!setup)throw Error('UNEXPECTED_LIVE_UI_ROUTE:'+new URL(req.url,location.origin).pathname);
        return next(req.clone({url:session.url+(result?'/result':'/session'),setHeaders:{'x-measurement-key':session.key}})).pipe(tap({error: error=>routeReadErrors.push((result?'result':'setup')+':'+(error.status??error.name))}),map(event=>setup&&event instanceof HttpResponse?event.clone({body:(event.body as any).state}):event));
      }])),provideRouter([]),provideNoopAnimations(),
      {provide:MyAgentService,useValue:{context:()=>meta.owner,status:()=>request('/status')}},
      {provide:StartupService,useValue:{ready:signal(true)}},
      // Mail/account setup is outside this measurement. Saved-result HTTP is real.
      {provide:IntegrationsService,useValue:{getGmailSyncStatus:()=>of({accounts:[],minFromDate:'2026-01-01',maxToDate:'2026-12-31'})}},
    ]});
    // The route host is outside the fixture. Prevent automatic opening and await the real load explicitly.
    Object.defineProperty(TestBed.inject(Router),'url',{value:'/agent/onboarding'});
    const fixture=TestBed.createComponent(SetupComponent),component=fixture.componentInstance;
    const previousDisplay=document.body.style.getPropertyValue('display');
    document.body.style.setProperty('display','block','important');
    try{
      fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
      await (component as any).load(meta.state.businessNumber);
      if(!component.state())throw Error('LIVE_SETUP_LOAD_MISSING_STATE');
      (component as any).stopPolling();component.step.set(3);component.visible.set(true);
      await component.readResults();fixture.detectChanges();await fixture.whenStable();
      if(!component.results())throw Error('LIVE_RESULTS_READ_FAILED_BEFORE_START:'+JSON.stringify({hasState:!!component.state(),hasStatus:!!component.status(),routeReadErrors}));
      if(session.preflightOnly){
        await request('/observe',{preflight:true,baselineSaved:component.resultCount(['classified'])});
        return;
      }
      const baseline=component.resultCount(['classified']);
      const browserStart=performance.now(),started=await request('/start',{});
      const observations:any={origin:'server start receipt, same host wall clock; DOM observed after animation frame',browserRequestEpoch:performance.timeOrigin+browserStart,serverStartedAt:started.startedAt,baselineSaved:baseline,viewport:{width:window.innerWidth,height:window.innerHeight},firstCounterDisplayedMs:null,firstNewRecognizedRowInDomMs:null,firstNewRecognizedRowVisibleMs:null,allResultsObservedMs:null};
      component.classificationRequested.set(true);(component as any).startPolling();
      const deadline=Date.now()+1100000;
      while(Date.now()<deadline){
        fixture.detectChanges();await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
        const elapsed=Date.now()-started.startedAt,modal=document.querySelector('.owner-setup-dialog');
        const counter=modal?.querySelector('.classification-progress')?.getBoundingClientRect();
        if(component.resultCount(['classified'])>baseline&&counter&&counter.width>0&&counter.height>0&&counter.top<window.innerHeight&&counter.bottom>0)observations.firstCounterDisplayedMs??=elapsed;
        const rows=component.results()?.rows||[],index=rows.findIndex((row:any)=>selected.has(Number(row.measurementRowId)));
        const element=index<0?null:modal?.querySelectorAll('.source-row')[index];
        if(element){observations.firstNewRecognizedRowInDomMs??=elapsed;const rect=element.getBoundingClientRect();const pane=modal?.querySelector('.body')?.getBoundingClientRect();if(rect.width>0&&rect.height>0&&rect.top<Math.min(window.innerHeight,pane?.bottom||window.innerHeight)&&rect.bottom>Math.max(0,pane?.top||0))observations.firstNewRecognizedRowVisibleMs??=elapsed;}
        const progress=await request('/progress');
        if(progress.done&&progress.error){observations.workerError=progress.error;await request('/observe',observations);throw Error('REAL_WORKER_FAILED');}
        // Observe normal 1s component polling; do not force a faster final result read.
        if(progress.done&&Number(component.results()?.pending)===Number(progress.pendingSelected)&&component.resultCount(['classified'])>=baseline+progress.commits){
          fixture.detectChanges();await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
          observations.allResultsObservedMs=Date.now()-started.startedAt;
          observations.finalSaved=component.resultCount(['classified']);observations.finalVisibleRows=(component.results()?.rows||[]).length;observations.workerError=progress.error||null;
          await request('/observe',observations);expect(progress.error).toBeUndefined();
          (component as any).stopPolling();return;
        }
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      throw Error('LIVE_MEASUREMENT_TIMEOUT');
    }finally{(component as any).stopPolling();fixture.destroy();if(previousDisplay)document.body.style.setProperty('display',previousDisplay);else document.body.style.removeProperty('display');}
  },1200000);
});
