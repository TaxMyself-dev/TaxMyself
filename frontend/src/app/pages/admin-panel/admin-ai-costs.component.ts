import { AdminRowCardComponent, AdminViewportDirective } from '../../components/admin-row-card/admin-row-card.component';
import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from 'src/environments/environment';
import { InputTextComponent } from '../../components/input-text/input-text.component';
import { InputSelectComponent } from '../../components/input-select/input-select.component';
import { ButtonComponent } from '../../components/button/button.component';

@Component({selector:'app-admin-ai-costs',standalone:true,
 imports:[
    AdminRowCardComponent, AdminViewportDirective,CommonModule,ReactiveFormsModule,InputTextComponent,InputSelectComponent,ButtonComponent],
 templateUrl:'./admin-ai-costs.component.html',styleUrls:['./admin-ai-costs.component.scss']})
export class AdminAiCostsComponent implements OnInit {
  readonly form=new FormGroup({from:new FormControl(new Date().toISOString().slice(0,8)+'01'),to:new FormControl(new Date().toISOString().slice(0,10)),owner:new FormControl('all'),feature:new FormControl('all'),service:new FormControl('all'),provider:new FormControl(''),model:new FormControl(''),environment:new FormControl('production')});
  readonly features=[{name:'הכול',value:'all'},...['chat','voice_recording','documents','email_intake','auto_classification','form_fill','transaction_link'].map(value=>({name:this.label(value),value}))];
  readonly services=[{name:'הכול',value:'all'},...['language_model','transcription','document_analysis'].map(value=>({name:this.label(value),value}))];
  readonly environments=[{name:'הכול',value:'all'},{name:'ייצור',value:'production'},{name:'פיתוח (DEV)',value:'development'}];
  users:{name:string;value:string}[]=[{name:'הכול',value:'all'}];
  usersLoading=false;usersError='';
  data:any;operationMessage='';operationLoading=false;loading=false;error='';offset=0;selected:any=null;request=0;
  constructor(private readonly http:HttpClient) {}
  ngOnInit(){this.loadUsers();this.load();}
  loadUsers(){
    this.usersLoading=true;this.usersError='';
    this.http.get<{id:string;name:string;email?:string}[]>(environment.apiUrl+'admin/ai-costs/users').subscribe({next:rows=>{
      const names=rows.map(row=>row.name?.trim()||row.email||'משתמש ללא שם');
      const counts=new Map<string,number>();for(const name of names)counts.set(name,(counts.get(name)||0)+1);
      this.users=[{name:'הכול',value:'all'},...rows.map((row,index)=>({value:row.id,name:counts.get(names[index])>1&&row.email?names[index]+' · '+row.email:names[index]}))];
      this.usersLoading=false;
    },error:()=>{this.usersLoading=false;this.usersError='לא ניתן לטעון את רשימת המשתמשים. אפשר לנסות שוב.';}});
  }
  label(value:string):string {return ({chat:'צ׳אט',answer:'תשובה',title:'כותרת',follow_ups:'הצעות המשך',voice_recording:'הקלטות קוליות',transcription:'תמלול',language_model:'מודל שפה',document_analysis:'OCR / ניתוח מסמך',documents:'העלאת מסמכים',email_intake:'קליטת מיילים',auto_classification:'סיווג אוטומטי',form_fill:'מילוי טופס',transaction_link:'קישור לתנועה',pending:'ממתין לנתוני שימוש',unknown:'תוצאה לא ידועה',completed:'הושלם',failed:'נכשל'} as Record<string,string>)[value]||value;}
  money(value:any):string {return value===null||value===undefined?'חסר נתון':new Intl.NumberFormat('he-IL',{style:'currency',currency:'ILS',minimumFractionDigits:2,maximumFractionDigits:Number(value)!==0&&Math.abs(Number(value))<0.01?6:2}).format(Number(value));}
  load(offset=0){
    const sequence=++this.request;this.loading=true;this.error='';this.selected=null;this.offset=offset;
    let params=new HttpParams().set('offset',offset);
    for(const [key,value] of Object.entries(this.form.getRawValue())) if(value && (value!=='all'||key==='environment')) params=params.set(key,value);
    this.http.get<any>(environment.apiUrl+'admin/ai-costs',{params}).subscribe({next:data=>{if(sequence!==this.request)return;this.data=data;this.loading=false;},error:()=>{if(sequence!==this.request)return;this.data=null;this.loading=false;this.error='לא ניתן לטעון את העלויות. יש לבדוק הרשאות, התקנת סכימה והפעלת מדידה.';}});
  }
  sync(kind:'fx-sync'|'soniox-sync'|'reprice'){
    this.operationLoading=true;this.operationMessage='';
    const {from,to}=this.form.getRawValue();
    let pages=0;
    const step=(cursor?:string)=>this.http.post<any>(environment.apiUrl+'admin/ai-costs/'+kind,{from,to,...(cursor?{cursor}:{})}).subscribe({next:result=>{
      if(result.nextCursor && ++pages<100){step(result.nextCursor);return;}
      this.operationLoading=false;this.operationMessage=result.nextCursor?'עודכנה אצווה. נדרשת הרצה נוספת להשלמה.':'העדכון הסתיים. עלויות ללא מחירון או שער יישארו מסומנות כחסרות.';this.load();
    },error:()=>{this.operationLoading=false;this.operationMessage='העדכון לא הושלם. יש לבדוק את התקופה ואת הגדרות המקור; הנתונים שנשמרו לא נמחקו.';}});
    step();
  }
  costLabel(row:any):string{return this.money(row.costIls ?? row.cost_ils)+(+row.estimatedFx || +row.estimated_fx ? ' (משוער)' : '');}
  average(row:any):string{return +row.incomplete || !+row.events?'חסר נתון':this.money(Number(row.costIls)/Number(row.events))+(+row.estimatedFx?' (משוער)':'');}
  user(owner:string){this.form.controls.owner.setValue(owner||'all');this.load();}
}
