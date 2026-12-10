import { CommonModule } from '@angular/common';
import { Component, OnInit, OnDestroy, inject, input, signal, computed } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { Subscription, EMPTY, timer, switchMap, catchError, finalize, timeout, firstValueFrom } from 'rxjs';
import { environment } from 'src/environments/environment';
import { InputDateComponent } from 'src/app/components/input-date/input-date.component';
import { InputSelectComponent } from 'src/app/components/input-select/input-select.component';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { inputsSize } from 'src/app/shared/enums';

export const PIPELINE_LABELS = [
  ['LIST','איתור הודעות'],['READ','קריאת הודעות ואיתור קבצים'],['FILTER','סינון מקורות'],
  ['ATTACHMENTS','הורדת מצורפים'],['LINKS','הורדה מקישורים'],['INSPECT','בדיקת קבצים קלה'],
  ['STORE','שמירה ב־Drive ובמערכת'],['QUEUE','הכנסה לתור ללא הפעלת ניתוח'],
  ['ANALYZE','ניתוח AI ושמירת תשובה'],['COMPLETE','השלמת הטיפול במסמכים'],
];
export interface PipelineReport {
  run: { id:string; state:string; stageIndex:number; options:{stopAfter:string;sources:string;concurrency:number};startedAt:string;updatedAt:string;expiresAt:string;elapsedMs?:number;lastProgressAt?:string };
  stages:{stage:string;firstAt:string;lastAt:string;succeeded:number;failed:number;skipped:number;operationMs:number;waitMs:number;wallMs?:number}[];
  counts:{kind:string;state:string;count:number}[];
  events:{id:number;stage:string;itemId:string|null;outcome:string;elapsedMs:number;waitMs:number;details:Record<string,any>;at:string}[];
  nextCursor:number;
}
@Component({
  selector:'app-email-pipeline', standalone:true,
  imports:[CommonModule,ReactiveFormsModule,InputDateComponent,InputSelectComponent,ButtonComponent],
  templateUrl:'./email-pipeline.component.html',styleUrls:['./email-pipeline.component.scss'],
})
export class EmailPipelineComponent implements OnInit, OnDestroy {
  integrationId=input.required<number>(); minDate=input<Date|null>(null); maxDate=input<Date|null>(null);
  private readonly http=inject(HttpClient); private readonly fb=inject(FormBuilder);
  readonly size=inputsSize.AUTO;
  readonly available=signal(false); readonly busy=signal(false); readonly error=signal('');
  readonly disconnected=signal(false); readonly report=signal<PipelineReport|null>(null);
  readonly runs=signal<{id:string;state:string;stageIndex:number;startedAt:string}[]>([]);
  readonly stages=PIPELINE_LABELS.map(([value,name])=>({value,name}));
  readonly sources=[{value:'attachments',name:'מצורפים בלבד'},{value:'links',name:'קישורים בלבד'},{value:'both',name:'מצורפים וקישורים'}];
  readonly concurrency=[1,2,3,4].map(value=>({value,name:String(value)}));
  readonly form=this.fb.group({fromDate:this.fb.control<Date|null>(null,Validators.required),toDate:this.fb.control<Date|null>(null,Validators.required),stopAfter:['READ',Validators.required],sources:['attachments',Validators.required],concurrency:[2,Validators.required]});
  readonly active=computed(()=>['RUNNING','PAUSED','FAILED','EXPIRED'].includes(this.report()?.run.state||''));
  readonly paid=computed(()=>this.report()?.run.options.stopAfter==='ANALYZE'||this.report()?.run.options.stopAfter==='COMPLETE');
  private poll?:Subscription; private requests=new Subscription();
  private base=environment.apiUrl+'integrations/';
  ngOnInit(){
    this.requests.add(this.http.get<{available:boolean}>(this.base+'email-pipeline/capabilities').subscribe({next:r=>{this.available.set(r.available);if(r.available)this.loadRuns();},error:()=>this.error.set('לא ניתן לבדוק את זמינות המשיכה בשלבים.')}));
  }
  ngOnDestroy(){this.poll?.unsubscribe();this.requests.unsubscribe();}
  private loadRuns(){this.requests.add(this.http.get<ReturnType<typeof this.runs>>(this.base+`email/${this.integrationId()}/pipeline-runs`).subscribe({next:rows=>{this.runs.set(rows);if(rows[0])this.selectRun(rows[0].id);},error:()=>this.error.set('לא ניתן לטעון ריצות קודמות.')}));}
  label(stage:string){return PIPELINE_LABELS.find(([key])=>key===stage)?.[1]||stage;}
  stateLabel(state:string){return ({RUNNING:'בתהליך',PAUSED:'הבדיקה הסתיימה בשלב שנבחר',COMPLETE:'הסתיים',ATTENTION:'הסתיים עם פריטים לטיפול',FAILED:'נעצר עקב שגיאה',CANCELLED:'בוטל',EXPIRED:'תוקף הקבצים הזמניים פג'} as Record<string,string>)[state]||state;}
  private options(){return {stopAfter:this.form.controls.stopAfter.value,sources:this.form.controls.sources.value,concurrency:this.form.controls.concurrency.value};}
  private date(d:Date){return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
  start(){
    if(this.busy()||this.active()||this.form.invalid)return;
    const {fromDate,toDate}=this.form.getRawValue();if(!fromDate||!toDate||fromDate>toDate){this.error.set('יש לבחור טווח תאריכים תקין.');return;}
    this.mutate(`email/${this.integrationId()}/pipeline`,{fromDate:this.date(fromDate),toDate:this.date(toDate),options:this.options()});
  }
  resume(){const r=this.report();if(!r||r.run.state!=='PAUSED'||this.busy())return;this.mutate(`email-pipeline/${r.run.id}/continue`,{options:this.options()});}
  cancel(){const r=this.report();if(!r||this.busy())return;this.mutate(`email-pipeline/${r.run.id}/cancel`,{});}
  private mutate(path:string,body:unknown){
    this.busy.set(true);this.error.set('');
    this.requests.add(this.http.post<{id:string}>(this.base+path,body).pipe(finalize(()=>this.busy.set(false))).subscribe({next:r=>this.selectRun(r.id),error:e=>this.error.set(e.status===409?'קיימת ריצה פעילה או שהריצה אינה ניתנת להמשך. יש לרענן את המצב.':'הפעולה לא בוצעה. בדקו זמינות שרת והגדרות הריצה.')}));
  }
  selectRun(id:string){
    this.poll?.unsubscribe();this.report.set(null);this.disconnected.set(false);
    this.poll=timer(0,3000).pipe(switchMap(()=>this.http.get<PipelineReport>(this.base+`email-pipeline/${id}`).pipe(timeout(10000),catchError(()=>{this.disconnected.set(true);return EMPTY;})))).subscribe(r=>{
      const previous=this.report();this.report.set(r);this.disconnected.set(false);
      this.runs.update(rows=>[{id:r.run.id,state:r.run.state,stageIndex:r.run.stageIndex,startedAt:r.run.startedAt},...rows.filter(row=>row.id!==r.run.id)].slice(0,10));
      if(!previous)this.form.patchValue(r.run.options);
      if(!['RUNNING'].includes(r.run.state))this.poll?.unsubscribe();
    });
  }
  metric(stage:string){return this.report()?.stages.find(s=>s.stage===stage);}
  outcome(value:string){return ({STARTED:'התחלה',SUCCEEDED:'הצלחה',FAILED:'כישלון',SKIPPED:'דילוג',WAITING:'ממתין',WAIT_FINISHED:'המתנה הסתיימה',STAGE_FINISHED:'השלב הסתיים',DEPENDENCY_STARTED:'המתנה לתשובת שירות',DEPENDENCY_SUCCEEDED:'בקשת שירות הצליחה',DEPENDENCY_FAILED:'בקשת שירות נכשלה',COUNT:'כמות',BYTES:'בתים'} as Record<string,string>)[value]||value;}
  async downloadReport(){
    const r=this.report();if(!r||this.busy())return;this.busy.set(true);this.error.set('');
    try{let after=0;const events:PipelineReport['events']=[];let page:PipelineReport;do{page=await firstValueFrom(this.http.get<PipelineReport>(this.base+`email-pipeline/${r.run.id}?after=${after}`).pipe(timeout(15000)));events.push(...page.events);if(page.nextCursor<=after)break;after=page.nextCursor;}while(page.events.length===100);
      const blob=new Blob([JSON.stringify({...page,events},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=url;anchor.download=`email-run-${r.run.id}.json`;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch{this.error.set('הורדת הדוח נכשלה. אפשר לנסות שוב.');}finally{this.busy.set(false);}
  }
}
