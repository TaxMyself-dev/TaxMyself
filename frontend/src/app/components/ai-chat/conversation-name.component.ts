import { Component, ElementRef, Input, OnChanges, ViewChild } from '@angular/core';
import { ButtonComponent } from '../button/button.component';
import { ButtonSize } from '../button/button.enum';
import { InputTextComponent } from '../input-text/input-text.component';
@Component({selector:'app-conversation-name',standalone:true,imports:[ButtonComponent,InputTextComponent],
 template: `
 @if(editing){
  <fieldset [disabled]="busy" (keydown)="key($event)">
   <label #editor><span class="sr-only">שם השיחה</span><app-input-text ariaLabel="שם השיחה" [value]="draft" (onInputText)="draft=$event" /></label>
   <app-p-button buttonText="שמירה" [buttonSize]="small" [disabled]="busy || !draft.trim() || draft.trim().length>120" [isLoading]="busy" (onButtonClicked)="save()" />
   <app-p-button buttonText="ביטול" [buttonSize]="small" [disabled]="busy" variant="text" (onButtonClicked)="editing=false" />
  </fieldset>
  @if(error){<span role="alert">{{error}}</span>}
 } @else {
  <span class="name" dir="auto" [title]="title">{{title}}</span>
  <app-p-button buttonText="עריכת שם השיחה" icon="pi pi-pencil" [iconOnly]="true" [buttonSize]="small" variant="text" [disabled]="disabled" (onButtonClicked)="edit()" />
 }
 `,styles:[`
 :host{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap;color:var(--night-good, #204f56)}
 .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1;font-weight:600}
 fieldset{border:0;padding:0;margin:0;display:flex;gap:4px;align-items:center;min-width:0;width:100%}
 label{min-width:50px;flex:1} app-input-text{display:block;min-width:0}
 :host ::ng-deep input{width:100%;box-sizing:border-box;min-width:0}
 .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
 [role=alert]{font-size:12px;color:var(--night-red, #a42727);width:100%}
 @media (max-width: 768px) {
   .name{white-space:normal;overflow-wrap:anywhere}
   fieldset{display:grid;grid-template-columns:auto auto 1fr;gap:8px}
   label{grid-column:1 / -1;min-width:0}
   :host ::ng-deep input{min-height:40px}
 }
 `]})
export class ConversationNameComponent implements OnChanges {
 @Input() title='שיחה חדשה';@Input() conversationId='';@Input() disabled=false;
 @Input() rename:(id:string,name:string)=>Promise<void>=async()=>{};
 @ViewChild('editor') editor?:ElementRef<HTMLElement>;
 readonly small=ButtonSize.AUTO;editing=false;busy=false;draft='';error='';private generation=0;
 ngOnChanges(changes:any){if(changes.conversationId){++this.generation;this.editing=false;this.busy=false;this.error='';}}
 edit(){this.draft=this.title;this.editing=true;this.error='';setTimeout(()=>this.editor?.nativeElement.querySelector('input')?.focus());}
 key(event:KeyboardEvent){event.stopPropagation();if(event.key==='Escape'&&!this.busy){event.preventDefault();this.editing=false;}if(event.key==='Enter'){event.preventDefault();void this.save();}}
 async save(){const name=this.draft.trim();if(this.busy||!name||name.length>120)return;const generation=this.generation,id=this.conversationId;this.busy=true;this.error='';
  try{await this.rename(id,name);if(generation===this.generation)this.editing=false;}
  catch{if(generation===this.generation)this.error='לא ניתן לשמור את השם. אפשר לנסות שוב.';}
  finally{if(generation===this.generation)this.busy=false;}
 }
}
