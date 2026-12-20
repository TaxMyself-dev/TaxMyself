import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { InputTextComponent } from 'src/app/components/input-text/input-text.component';

type GmailStep = 'handoff' | 'account' | 'confirm' | 'permissions' | 'success';

type BankProvider = 'bank' | 'card';
type BankStep = 'intro' | 'sources' | 'permissions' | 'verify' | 'items' | 'review' | 'finish';
interface DemoBankSource {
  sourceName: string;
  sourceType: 'BANK_ACCOUNT' | 'CREDIT_CARD';
}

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
      @if (state?.provider === 'gmail' && (state.authorization === 'started' || gmailStep === 'success')) {
        <div class="bank-demo" aria-labelledby="gmail-demo-title">
          <p class="demo-location">{{ gmailStep === 'handoff' || gmailStep === 'success' ? 'Composio' : 'Gmail' }} · הדגמה</p>
          @switch (gmailStep) {
            @case ('handoff') {
              <h3 id="gmail-demo-title">חיבור Gmail דרך Composio</h3>
              <p>בשלב הבא בוחרים תיבת Gmail לדוגמה.</p>
              <app-p-button buttonText="המשך לבחירת תיבה" [disabled]="busy" (onButtonClicked)="gmailStep = 'account'" />
            }
            @case ('account') {
              <h3 id="gmail-demo-title">בחירת תיבת Gmail לדוגמה</h3>
              <div class="actions">
                @for (mailbox of choices.mailboxes; track mailbox.key) {
                  <app-p-button [buttonText]="mailbox.email" [disabled]="busy" (onButtonClicked)="chooseGmailMailbox(mailbox.key)" />
                } @empty {
                  <p>אין תיבות זמינות להדגמה.</p>
                }
              </div>
            }
            @case ('confirm') {
              <h3 id="gmail-demo-title">המשך ל־Composio עם התיבה שנבחרה</h3>
              <p><bdi>{{ gmailMailboxEmail }}</bdi></p>
              <div class="actions">
                <app-p-button buttonText="המשך להרשאות" [disabled]="busy" (onButtonClicked)="gmailStep = 'permissions'" />
                <app-p-button buttonText="בחירת תיבה אחרת" [disabled]="busy" (onButtonClicked)="gmailStep = 'account'" />
              </div>
            }
            @case ('permissions') {
              <h3 id="gmail-demo-title">אישור גישה לתיבת הדמו</h3>
              <p><bdi>{{ gmailMailboxEmail }}</bdi></p>
              <p>ההרשאה המדומה מאפשרת ל־Keepintax להציג איסוף מסמכים מתיבת הדוגמה.</p>
              <div class="actions">
                <app-p-button buttonText="אישור וחיבור Gmail" [disabled]="busy || !gmailMailboxEmail" (onButtonClicked)="approveGmail()" />
                <app-p-button buttonText="חזרה" [disabled]="busy" (onButtonClicked)="gmailStep = 'confirm'" />
              </div>
            }
            @case ('success') {
              <h3 id="gmail-demo-title" role="status">Gmail התחבר בהצלחה</h3>
              <app-p-button buttonText="חזרה ל־Keepintax" [disabled]="busy" (onButtonClicked)="returnToHost()" />
            }
          }
          @if (gmailStep !== 'success') {
            <div class="actions">
              <app-p-button buttonText="ביטול החיבור" [disabled]="busy" (onButtonClicked)="cancelGmail()" />
              <app-p-button buttonText="הדגם תקלה" [disabled]="busy" (onButtonClicked)="outcome('failure')" />
            </div>
          }
        </div>
      }
      <div *ngIf="state?.authorization === 'started' && state.provider !== 'gmail'">
        @if (state.provider === 'bank') {
          <div class="bank-demo" aria-labelledby="bank-demo-title">
            <p class="demo-location">{{ bankStep === 'verify' || bankStep === 'items' || bankStep === 'review' ? bankProviderName : 'פיזבק' }} · הדגמה</p>
            @switch (bankStep) {
              @case ('intro') {
                <h3 id="bank-demo-title">שיתוף מידע פיננסי</h3>
                <p>בהדגמה משתמשים בחשבונות ובכרטיסים לדוגמה.</p>
                <app-p-button buttonText="בחירת מקור מידע" [disabled]="busy" (onButtonClicked)="bankStep = 'sources'" />
              }
              @case ('sources') {
                <h3 id="bank-demo-title">מאיפה לשתף מידע?</h3>
                <div class="actions">
                  <app-p-button buttonText="בנק הפועלים" [disabled]="busy" (onButtonClicked)="startBankProvider('bank')" />
                  <app-p-button buttonText="מקס" [disabled]="busy" (onButtonClicked)="startBankProvider('card')" />
                </div>
                @if (selection.length) {
                  <app-p-button buttonText="לסיום ושמירת החיבורים" [disabled]="busy" (onButtonClicked)="bankStep = 'finish'" />
                }
              }
              @case ('permissions') {
                <h3 id="bank-demo-title">שיתוף מידע מ{{ bankProviderName }}</h3>
                <p>{{ bankProvider === 'bank' ? 'פרטים, יתרות ותנועות בחשבון' : 'פרטים, יתרות ותנועות בכרטיס' }}</p>
                <p>משך שיתוף להדגמה</p>
                <div class="actions">
                  @for (duration of durations; track duration) {
                    <app-p-button [buttonText]="(duration === bankDuration ? '✓ ' : '') + duration"
                      [disabled]="busy" (onButtonClicked)="bankDuration = duration" />
                  }
                </div>
                <div class="actions">
                  <app-p-button [buttonText]="'אישור ומעבר אל ' + bankProviderName" [disabled]="busy" (onButtonClicked)="bankStep = bankProvider === 'card' ? 'verify' : 'items'" />
                  <app-p-button buttonText="חזרה" [disabled]="busy" (onButtonClicked)="bankStep = 'sources'" />
                </div>
              }
              @case ('verify') {
                <h3 id="bank-demo-title">כניסה מדומה למקס</h3>
                <p>המשיכו עם פרופיל ההדגמה, נועם לוי.</p>
                <div class="actions">
                  <app-p-button buttonText="אימות מדומה והמשך" [disabled]="busy" (onButtonClicked)="bankStep = 'items'" />
                  <app-p-button buttonText="חזרה" [disabled]="busy" (onButtonClicked)="bankStep = 'permissions'" />
                </div>
              }
              @case ('items') {
                <h3 id="bank-demo-title">{{ bankProvider === 'bank' ? 'אילו חשבונות לשתף?' : 'אילו כרטיסים לשתף?' }}</h3>
                <p>אפשר לבחור פריט אחד או יותר.</p>
                <div class="actions">
                  @for (source of providerSources; track source.sourceName) {
                    <app-p-button [buttonText]="(providerSelection.includes(source.sourceName) ? '✓ ' : '') + sourceLabel(source.sourceName)"
                      [disabled]="busy" (onButtonClicked)="toggleProviderSource(source.sourceName)" />
                  } @empty {
                    <p>אין מקורות מסוג זה בחשבון הדמו.</p>
                  }
                </div>
                <div class="actions">
                  <app-p-button buttonText="סקירת ההרשאה" [disabled]="busy || !providerSelection.length" (onButtonClicked)="bankStep = 'review'" />
                  <app-p-button buttonText="חזרה" [disabled]="busy" (onButtonClicked)="bankStep = bankProvider === 'card' ? 'verify' : 'permissions'" />
                </div>
              }
              @case ('review') {
                <h3 id="bank-demo-title">אישור שיתוף המידע</h3>
                <ul>
                  @for (name of providerSelection; track name) {
                    <li>{{ sourceLabel(name) }}</li>
                  }
                </ul>
                <p>משך השיתוף בהדגמה · {{ bankDuration }}</p>
                <div class="actions">
                  <app-p-button buttonText="אישור וחזרה לפיזבק" [disabled]="busy" (onButtonClicked)="approveBankProvider()" />
                  <app-p-button buttonText="חזרה" [disabled]="busy" (onButtonClicked)="bankStep = 'items'" />
                </div>
              }
              @case ('finish') {
                <h3 id="bank-demo-title">ההרשאה בהדגמה הושלמה</h3>
                <p>{{ selection.length }} מקורות לדוגמה נבחרו.</p>
                <div class="actions">
                  <app-p-button buttonText="סיום ושמירת החיבורים" [disabled]="busy" (onButtonClicked)="finishBankDemo()" />
                  <app-p-button buttonText="שיתוף מידע ממקור נוסף" [disabled]="busy" (onButtonClicked)="bankStep = 'sources'" />
                </div>
              }
            }
          </div>
        }
        <div class="choices" *ngFor="let mailbox of choices.mailboxes">
          <app-p-button [buttonText]="(mailboxKey === mailbox.key ? '✓ ' : '') + mailbox.email"
            [disabled]="busy" (onButtonClicked)="mailboxKey = mailbox.key" />
        </div>
        <div class="actions">
          @if (state.provider !== 'bank') {
            <app-p-button buttonText="הדגם הצלחה" [disabled]="busy" (onButtonClicked)="outcome('success')" />
          }
          <app-p-button buttonText="הדגם ביטול" [disabled]="busy" (onButtonClicked)="outcome('cancel')" />
          <app-p-button buttonText="הדגם תקלה" [disabled]="busy" (onButtonClicked)="outcome('failure')" />
          <app-p-button *ngIf="state.provider === 'bank'" buttonText="הרשאה הושלמה, אימות ממתין" [disabled]="busy || !selection.length" (onButtonClicked)="outcome('pending')" />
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
  styles: [`section{max-width:52rem;margin:1.5rem auto;padding:1.5rem;border:1px solid #ddd;border-radius:1rem}.actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-block:1rem}.choices{margin-block:.5rem}.bank-demo{padding:clamp(.75rem,3vw,1.5rem);background:#f2f7f7;border-inline-start:.25rem solid #125d63;border-radius:.5rem}.demo-location{color:#125d63;font-weight:700}`],
})
export class OnboardingDemoProviderComponent implements OnChanges {
  @Input() attemptId = '';
  @Input({required:true}) ownerUid = '';
  @Input() apiRoot = environment.apiUrl;
  /** Host maps this server-derived enum to its own current route, never a callback query. */
  @Output() returned = new EventEmitter<'onboarding-connections'|'settings-connections'>();
  state: any = null; choices: any = {}; selection: string[] = []; mailboxKey = '';
  gmailStep: GmailStep = 'handoff';
  bankStep: BankStep = 'intro';
  bankProvider: BankProvider = 'bank';
  readonly durations = ['יום אחד', '3 חודשים', '6 חודשים', 'שנה'];
  bankDuration = 'שנה';
  providerSelection: string[] = [];

  from = '2026-11-01'; to = '2026-11-30'; busy = false; error = ''; private revision=0;
  constructor(private readonly http: HttpClient) {}
  ngOnChanges() { this.revision++;this.busy=false;this.state=null;this.choices={};this.selection=[];this.mailboxKey='';this.gmailStep='handoff';this.bankStep='intro';this.providerSelection=[]; if(this.attemptId) void this.refresh(); }
  private path(suffix='') { return `${this.apiRoot.replace(/\/$/,'')}/demo-data/onboarding/connections/${encodeURIComponent(this.attemptId)}${suffix}`; }
  async refresh() {
    await this.run(async()=>Promise.all([
      firstValueFrom(this.http.get(this.path())),firstValueFrom(this.http.get(this.path('/choices'))),
    ]),([state,choices])=>{this.state=state;this.choices=choices;if(state.authorization!=='started'||this.bankStep==='intro')this.selection=[...(state.selection||[])];if(state.provider!=='gmail'||state.authorization!=='started'||this.gmailStep==='handoff')this.mailboxKey=state.mailboxKey||'';});
  }
  get bankProviderName(): string {
    return this.bankProvider === 'bank' ? 'בנק הפועלים' : 'מקס';
  }

  get providerSources(): DemoBankSource[] {
    const type = this.bankProvider === 'bank' ? 'BANK_ACCOUNT' : 'CREDIT_CARD';
    return (this.choices.sources ?? []).filter((source: DemoBankSource) => source.sourceType === type);
  }

  sourceLabel(name: string): string {
    const label = this.bankProvider === 'bank' ? 'חשבון לדוגמה' : 'כרטיס לדוגמה';
    return label + ' · •••• ' + name.slice(-4);
  }

  startBankProvider(provider: BankProvider): void {
    this.bankProvider = provider;
    this.bankDuration = 'שנה';
    this.providerSelection = this.providerSources.map(source => source.sourceName)
      .filter(name => this.selection.includes(name));
    this.bankStep = 'permissions';
  }

  toggleProviderSource(name: string): void {
    this.providerSelection = this.providerSelection.includes(name)
      ? this.providerSelection.filter(selected => selected !== name)
      : [...this.providerSelection, name];
  }

  approveBankProvider(): void {
    if (!this.providerSelection.length) return;
    const providerNames = new Set(this.providerSources.map(source => source.sourceName));
    this.selection = [...this.selection.filter(name => !providerNames.has(name)), ...this.providerSelection];
    this.bankStep = 'finish';
  }

  async finishBankDemo(): Promise<void> {
    if (!this.selection.length || this.busy) return;
    const revision = this.revision;
    await this.outcome('success');
    if (revision === this.revision && this.state?.authorization === 'verified') this.returnToHost();
  }

  get gmailMailboxEmail(): string | undefined {
    return this.choices.mailboxes?.find((mailbox: { key: string; email: string }) =>
      mailbox.key === this.mailboxKey
    )?.email;
  }

  chooseGmailMailbox(key: string): void {
    this.mailboxKey = key;
    this.gmailStep = 'confirm';
  }

  async approveGmail(): Promise<void> {
    if (this.busy || !this.gmailMailboxEmail) return;
    const revision = this.revision;
    await this.outcome('success');
    if (revision === this.revision && this.state?.authorization === 'verified') this.gmailStep = 'success';
  }

  async cancelGmail(): Promise<void> {
    if (this.busy) return;
    const revision = this.revision;
    await this.outcome('cancel');
    if (revision === this.revision && this.state?.authorization === 'canceled') this.returnToHost();
  }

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
