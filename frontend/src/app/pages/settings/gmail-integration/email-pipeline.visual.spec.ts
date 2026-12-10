import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { of } from 'rxjs';
import { EmailPipelineComponent } from './email-pipeline.component';

describe('staged email responsive fixture',()=>{
  it('exposes the real component for desktop/mobile geometry and screenshots',async()=>{
    if (!(window as any).__karma__?.config?.pipelineVisual) { pending('Requires the dedicated pipeline visual runner'); return; }
    TestBed.configureTestingModule({imports:[EmailPipelineComponent],providers:[provideRouter([]),provideNoopAnimations(),providePrimeNG({theme:{preset:Aura}}),{provide:HttpClient,useValue:{get:(url:string)=>of(url.endsWith('capabilities')?{available:true}:[])}}]});
    const f=TestBed.createComponent(EmailPipelineComponent);f.componentRef.setInput('integrationId',17);
    f.componentInstance.report.set({run:{id:'fixture',state:'PAUSED',stageIndex:4,options:{stopAfter:'ATTACHMENTS',sources:'attachments',concurrency:2},startedAt:'2026-12-10T08:00:00Z',updatedAt:'2026-12-10T08:01:00Z',expiresAt:'2026-12-11T08:00:00Z'},stages:[{stage:'LIST',firstAt:'',lastAt:'',succeeded:2,failed:0,skipped:0,operationMs:1600,waitMs:0},{stage:'READ',firstAt:'',lastAt:'',succeeded:39,failed:1,skipped:0,operationMs:16000,waitMs:600}],counts:[],events:[{id:1,stage:'READ',itemId:'item',outcome:'FAILED',elapsedMs:50000,waitMs:0,details:{code:'ER_LOCK_WAIT_TIMEOUT',reason:'DATABASE_ROUND_TRIP'},at:'2026-12-10T08:01:00Z'}],nextCursor:1});
    f.detectChanges();await f.whenStable();
    const details=f.nativeElement.querySelector('details') as HTMLDetailsElement;details.open=true;
    Object.assign(f.nativeElement.style,{display:'block',maxWidth:'1100px',margin:'0 auto',padding:'12px',boxSizing:'border-box'});
    const completion=new Promise<void>(resolve=>(window as any).__pipelineVisual={ready:true,finish:resolve});
    await completion;
    expect((window as any).__pipelineVisual.captured).toEqual([1280,375]);
    f.destroy();
  },60000);
});
