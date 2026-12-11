import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { InputTextComponent } from 'src/app/components/input-text/input-text.component';

/** Embedded by the onboarding/settings host; no alternate onboarding or guard bypass. */
@Component({
  selector: 'app-onboarding-demo-provider', standalone: true,
  imports: [CommonModule, ButtonComponent, InputTextComponent],
  template: `
    <section dir="rtl" aria-labelledby="demo-provider-title">
      <h2 id="demo-provider-title">ספק סינתטי — הדמיה ב־DEV בלבד</h2>
      <p>אין כאן גישה לבנק, לכרטיס אשראי או למייל אמיתי. אימות וייבוא מוצגים כמצבים נפרדים.</p>
      <p role="alert" *ngIf="error">{{ error }}</p>
      <p aria-live="polite" *ngIf="state">אימות: {{state.authorization}} · זמינות: {{state.availability}} · איסוף: {{state.imported}}</p>
      <div *ngIf="state?.authorization === 'started'">
        <div class="choices" *ngFor="let source of choices.sources">
          <app-p-button [buttonText]="(selection.includes(source.sourceName) ? '✓ ' : '') + source.sourceName + ' · ' + source.sourceType"
            [disabled]="busy" (onButtonClicked)="toggle(source.sourceName)" />
        </div>
        <div class="choices" *ngFor="let mailbox of choices.mailboxes">
          <app-p-button [buttonText]="(mailboxKey === mailbox.key ? '✓ ' : '') + mailbox.email"
            [disabled]="busy" (onButtonClicked)="mailboxKey = mailbox.key" />
        </div>
        <div class="actions">
          <app-p-button buttonText="הדגם הצלחה" [disabled]="busy" (onButtonClicked)="outcome('success')" />
          <app-p-button buttonText="הדגם ביטול" [disabled]="busy" (onButtonClicked)="outcome('cancel')" />
          <app-p-button buttonText="הדגם תקלה" [disabled]="busy" (onButtonClicked)="outcome('failure')" />
          <app-p-button *ngIf="state.provider === 'bank'" buttonText="הרשאה הושלמה, אימות ממתין" [disabled]="busy" (onButtonClicked)="outcome('pending')" />
        </div>
      </div>
      <div class="actions" *ngIf="state?.provider === 'bank' && ['pending','verified'].includes(state.authorization)">
        <app-p-button buttonText="בדיקת DEV: השלם אימות" [disabled]="busy" (onButtonClicked)="complete(false)" />
        <app-p-button buttonText="בדיקת DEV: הדגם כשל בייבוא" [disabled]="busy" (onButtonClicked)="complete(true)" />
      </div>
      <div *ngIf="state?.origin !== 'onboarding' && state?.provider !== 'bank' && state?.authorization === 'verified'">
        <p>החיבור לבדו אינו אוסף מסמכים. בחרו טווח והתחילו איסוף במפורש.</p>
        <app-input-text labelText="מתאריך (YYYY-MM-DD)" [value]="from" (onInputText)="from=$event" />
        <app-input-text labelText="עד תאריך (YYYY-MM-DD)" [value]="to" (onInputText)="to=$event" />
        <div class="actions">
          <app-p-button buttonText="התחל איסוף ממתין" [disabled]="busy" (onButtonClicked)="collect('running')" />
          <app-p-button buttonText="השלם איסוף / נסה שוב" [disabled]="busy" (onButtonClicked)="collect('completed')" />
          <app-p-button buttonText="הדגם תוצאה ריקה" [disabled]="busy" (onButtonClicked)="collect('empty')" />
          <app-p-button buttonText="הדגם תקלה באיסוף" [disabled]="busy" (onButtonClicked)="collect('failed')" />
        </div>
      </div>
      <div class="actions">
        <app-p-button buttonText="בדוק מצב מהשרת" [disabled]="busy" (onButtonClicked)="refresh()" />
        <app-p-button buttonText="חזור למסך שממנו יצאתי" [disabled]="busy || !state" (onButtonClicked)="returnToHost()" />
      </div>
    </section>`,
  styles: [`section{max-width:52rem;margin:1.5rem auto;padding:1.5rem;border:1px solid #ddd;border-radius:1rem}.actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-block:1rem}.choices{margin-block:.5rem}`],
})
export class OnboardingDemoProviderComponent implements OnChanges {
  @Input() attemptId = '';
  @Input({required:true}) ownerUid = '';
  @Input() apiRoot = environment.apiUrl;
  /** Host maps this server-derived enum to its own current route, never a callback query. */
  @Output() returned = new EventEmitter<'onboarding-connections'|'settings-connections'>();
  state: any = null; choices: any = {}; selection: string[] = []; mailboxKey = '';
  from = '2026-11-01'; to = '2026-11-30'; busy = false; error = ''; private revision=0;
  constructor(private readonly http: HttpClient) {}
  ngOnChanges() { this.revision++;this.busy=false;this.state=null;this.choices={};this.selection=[];this.mailboxKey=''; if(this.attemptId) void this.refresh(); }
  private path(suffix='') { return `${this.apiRoot.replace(/\/$/,'')}/demo-data/onboarding/connections/${encodeURIComponent(this.attemptId)}${suffix}`; }
  async refresh() {
    await this.run(async()=>Promise.all([
      firstValueFrom(this.http.get(this.path())),firstValueFrom(this.http.get(this.path('/choices'))),
    ]),([state,choices])=>{this.state=state;this.choices=choices;this.selection=[...(state.selection||[])];this.mailboxKey=state.mailboxKey||'';});
  }
  toggle(name:string) { this.selection=this.selection.includes(name)?this.selection.filter(s=>s!==name):[...this.selection,name]; }
  async outcome(outcome:string) { await this.run(async()=>firstValueFrom(this.http.post(this.path('/outcome'),{outcome,selection:this.selection,mailboxKey:this.mailboxKey}))); }
  async complete(importFailure:boolean) { await this.run(async()=>firstValueFrom(this.http.post(this.path('/complete-verification'),{importFailure}))); }
  async collect(outcome:string) { await this.run(async()=>firstValueFrom(this.http.post(`${this.apiRoot.replace(/\/$/,'')}/demo-data/onboarding/mailboxes/${encodeURIComponent(this.attemptId)}/collect`,{from:this.from,to:this.to,outcome}))); }
  returnToHost() { if(['onboarding-connections','settings-connections'].includes(this.state?.returnTarget))this.returned.emit(this.state.returnTarget); }
  private async run(work:()=>Promise<any>, apply:(value:any)=>void=value=>{this.state=value;}) {
    if(this.busy)return;const revision=this.revision;this.busy=true;this.error='';
    try{const value=await work();if(revision===this.revision)apply(value);}
    catch{if(revision===this.revision){this.state=null;this.choices={};this.error='לא ניתן להשלים את פעולת ההדמיה. יש לבדוק כניסה, בעלות וסביבת DEV.';}}
    finally{if(revision===this.revision)this.busy=false;}
  }
}
