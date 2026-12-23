import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { CheckboxModule } from 'primeng/checkbox';
import { RadioButtonModule } from 'primeng/radiobutton';
import { firstValueFrom } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { InputTextComponent } from 'src/app/components/input-text/input-text.component';

type MailStep = 'handoff' | 'account' | 'confirm' | 'permissions' | 'success';

type BankProvider = 'bank' | 'card';
type BankStep = 'intro' | 'sources' | 'identity' | 'permissions' | 'handoff' | 'verify' | 'items' | 'review' | 'returning' | 'finish';
interface DemoBankSource {
  sourceName: string;
  sourceType: 'BANK_ACCOUNT' | 'CREDIT_CARD';
}

/** Embedded by the onboarding/settings host; no alternate onboarding or guard bypass. */
@Component({
  selector: 'app-onboarding-demo-provider', standalone: true,
  imports: [CommonModule, FormsModule, CheckboxModule, RadioButtonModule, ButtonComponent, InputTextComponent],
  template: `
    @if (state?.provider === 'bank') {
      <section class="finance-demo" dir="rtl" [attr.data-destination]="bankDestination"
        [attr.data-step]="state.authorization === 'started' ? bankStep : null" aria-labelledby="bank-demo-title">
        <header class="finance-header">
          <strong>{{ bankDestination === 'feezback' ? 'פיזבק' : bankProviderName }}</strong>
          <span>הדגמת Keepintax · נתוני תרגול</span>
        </header>
        @if (state.authorization === 'started') {
          <div class="finance-content">
            @switch (bankStep) {
              @case ('intro') {
                <div class="finance-transit" role="status"><i aria-hidden="true"></i><h2 id="bank-demo-title">מעבירים אותך לפיזבק</h2></div>
              }
              @case ('sources') {
                <h2 id="bank-demo-title">מאיפה לשתף את המידע?</h2>
                <app-p-button class="finance-source-select" buttonText="מקור מידע" icon="pi pi-chevron-down" variant="outlined"
                  [disabled]="busy" (onButtonClicked)="bankSourceMenu = !bankSourceMenu" />
                @if (bankSourceMenu) {
                <div class="finance-providers">
                  <article><i class="pi pi-building" aria-hidden="true"></i>
                    <app-p-button buttonText="בחירת בנק הפועלים" variant="text" [disabled]="busy" (onButtonClicked)="startBankProvider('bank')" />
                  </article>
                  <article><i class="pi pi-credit-card" aria-hidden="true"></i>
                    <app-p-button buttonText="בחירת מקס" variant="text" [disabled]="busy" (onButtonClicked)="startBankProvider('card')" />
                  </article>
                </div>
                }
                @if (selection.length) {
                  <app-p-button buttonText="חזרה לסיכום" variant="text" (onButtonClicked)="bankStep = 'finish'" />
                }
              }
              @case ('identity') {
                <h2 id="bank-demo-title">מתן הרשאה</h2>
                <div class="finance-field"><span>מקור מידע</span>{{ bankProviderName }}</div>
                <fieldset class="finance-account-kind">
                  <legend>סוג החשבון</legend>
                  @for (kind of bankAccountKinds; track kind; let index = $index) {
                    <div>
                      <p-radioButton [inputId]="'finance-account-kind-' + index" name="finance-account-kind"
                        [value]="kind" [(ngModel)]="bankAccountKind" />
                      <label [for]="'finance-account-kind-' + index">{{ kind }}</label>
                    </div>
                  }
                </fieldset>
                <h3>אמצעי זיהוי</h3>
                <div class="finance-field"><span>אמצעי זיהוי</span>תעודת זהות</div>
                <div class="finance-field"><span>מספר תעודת זהות לדוגמה</span><bdi>{{ demoIdentity }}</bdi></div>
                <div class="finance-actions">
                  <app-p-button buttonText="המשך להרשאות" (onButtonClicked)="bankStep = 'permissions'" />
                  <app-p-button buttonText="חזרה" variant="text" (onButtonClicked)="bankStep = 'sources'" />
                </div>
              }
              @case ('permissions') {
                <h2 id="bank-demo-title">איזה מידע לשתף?</h2>
                <div class="finance-summary"><strong>{{ bankProviderName }}</strong><p>{{ bankProvider === 'bank' ? 'פרטי חשבון, יתרות ותנועות' : 'פרטי כרטיס ותנועות אשראי' }}</p></div>
                <div class="finance-baskets" aria-label="המידע שנכלל בשיתוף">
                  <span><i class="pi pi-building" aria-hidden="true"></i>פרטים</span>
                  <span><i class="pi pi-wallet" aria-hidden="true"></i>יתרות</span>
                  <span><i class="pi pi-arrow-right-arrow-left" aria-hidden="true"></i>תנועות</span>
                </div>
                <h3>למשך כמה זמן לשתף את המידע?</h3>
                <div class="finance-durations">
                  @for (duration of durations; track duration) {
                    <app-p-button [class.finance-chosen]="duration === bankDuration" [buttonText]="(duration === bankDuration ? '✓ ' : '') + duration" variant="outlined"
                      [disabled]="busy" (onButtonClicked)="bankDuration = duration" />
                  }
                </div>
                <div class="finance-consent">
                  <p-checkbox inputId="finance-sharing-consent" [binary]="true" [(ngModel)]="bankConsent" [disabled]="busy" />
                  <label for="finance-sharing-consent">אני מאשר/ת את שיתוף המידע בהדגמה</label>
                </div>
                <div class="finance-actions">
                  <app-p-button [buttonText]="'אישור ומעבר אל ' + bankProviderName" [disabled]="busy || !bankConsent" (onButtonClicked)="showBankTransition('handoff', 'verify')" />
                  <app-p-button buttonText="חזרה" variant="text" (onButtonClicked)="bankStep = 'identity'" />
                </div>
              }
              @case ('handoff') {
                <div class="finance-transit" role="status"><i aria-hidden="true"></i><h2 id="bank-demo-title">מעבירים אותך אל {{ bankProviderName }}</h2><p>שם תוכלו לבחור את {{ bankProvider === 'bank' ? 'החשבונות' : 'הכרטיסים' }} לשיתוף.</p></div>
              }
              @case ('verify') {
                <div class="finance-identify">
                  <h2 id="bank-demo-title">הזדהות ב{{ bankProviderName }}</h2>
                  <p>הקלידו את מספר תעודת הזהות לדוגמה <bdi><strong>{{ demoIdentity }}</strong></bdi>.</p>
                  <app-input-text class="finance-demo-id" labelText="תעודת זהות לדוגמה" ariaLabel="תעודת זהות לדוגמה" placeholder="הקלידו מספר לדוגמה"
                    (onInputText)="bankDemoIdValid = $event === demoIdentity" />
                  <div class="finance-actions">
                    <app-p-button buttonText="אישור זהות והמשך" [disabled]="!bankDemoIdValid || busy" (onButtonClicked)="bankStep = 'items'" />
                    <app-p-button buttonText="חזרה" variant="text" (onButtonClicked)="bankStep = 'permissions'" />
                  </div>
                </div>
              }
              @case ('items') {
                <h2 id="bank-demo-title">{{ bankProvider === 'bank' ? 'מאילו חשבונות לשתף מידע?' : 'מאילו כרטיסים לשתף מידע?' }}</h2>
                <p>בחרו אחד או יותר מהפריטים של נועם לוי.</p>
                <div class="finance-items">
                  @for (source of providerSources; track source.sourceName) {
                    <article [class.selected]="providerSelection.includes(source.sourceName)">
                      <span class="finance-item-mark" aria-hidden="true"><i [class]="bankProvider === 'bank' ? 'pi pi-building' : 'pi pi-credit-card'"></i></span>
                      <app-p-button [buttonText]="(providerSelection.includes(source.sourceName) ? '✓ ' : '') + sourceLabel(source.sourceName)"
                        variant="outlined" [disabled]="busy" (onButtonClicked)="toggleProviderSource(source.sourceName)" />
                    </article>
                  } @empty {
                    <p>אין מקורות מסוג זה בחשבון הדמו.</p>
                  }
                </div>
                <div class="finance-actions">
                  <app-p-button buttonText="סקירת ההרשאה" [disabled]="busy || !providerSelection.length" (onButtonClicked)="bankStep = 'review'" />
                  <app-p-button buttonText="חזרה" variant="text" (onButtonClicked)="bankDemoIdValid = false; bankStep = 'verify'" />
                </div>
              }
              @case ('review') {
                <h2 id="bank-demo-title">אישור שיתוף המידע</h2>
                <p>ההרשאה מאפשרת לפיזבק להעביר ל־Keepintax את המידע שבחרתם.</p>
                <div class="finance-summary finance-review-summary">
                  <strong>{{ bankProviderName }} · נועם לוי</strong>
                  <ul>
                    @for (name of providerSelection; track name) { <li>{{ sourceLabel(name) }}</li> }
                  </ul>
                  <p>משך השיתוף · {{ bankDuration }}</p>
                </div>
                <div class="finance-actions">
                  <app-p-button buttonText="אישור וחזרה לפיזבק" [disabled]="busy" (onButtonClicked)="approveBankProvider()" />
                  <app-p-button buttonText="חזרה" variant="text" (onButtonClicked)="bankStep = 'items'" />
                </div>
              }
              @case ('returning') {
                <div class="finance-transit" role="status"><i aria-hidden="true"></i><h2 id="bank-demo-title">מעבירים את האישור לפיזבק</h2></div>
              }
              @case ('finish') {
                <h2 id="bank-demo-title">שיתוף המידע אושר</h2>
                <div class="finance-summary"><strong>{{ selection.length }} מקורות נבחרו לשיתוף</strong><p>אפשר להוסיף מקור נוסף או להמשיך לאונבורדינג.</p></div>
                <div class="finance-actions">
                  <app-p-button buttonText="סיום וחזרה ל־Keepintax" [isLoading]="busy" [disabled]="busy" (onButtonClicked)="finishBankDemo()" />
                  <app-p-button buttonText="שיתוף מידע ממקור נוסף" variant="outlined" [disabled]="busy" (onButtonClicked)="bankStep = 'sources'" />
                </div>
              }
            }
            @if (bankStep === 'sources' || bankStep === 'identity' || bankStep === 'permissions' || bankStep === 'verify' || bankStep === 'items' || bankStep === 'review') {
              <footer class="finance-footer"><app-p-button buttonText="ביטול וחזרה ל־Keepintax" variant="text" [disabled]="busy" (onButtonClicked)="cancelBankDemo()" /></footer>
            }
          </div>
        } @else {
          <div class="finance-content">
            <h2 id="bank-demo-title">{{ state.authorization === 'pending' ? 'ההרשאה ממתינה לאישור' : state.authorization === 'verified' ? 'חיבור המקורות הושלם' : 'החיבור הסתיים' }}</h2>
            <div class="finance-actions">
              @if (state.authorization === 'pending') {
                <app-p-button buttonText="השלמת החיבור" [isLoading]="busy" [disabled]="busy" (onButtonClicked)="complete(false)" />
              }
              <app-p-button buttonText="חזרה ל־Keepintax" [disabled]="busy" (onButtonClicked)="returnToHost()" />
            </div>
          </div>
        }
      </section>
    } @else if (!state) {
      <section class="finance-demo" dir="rtl">
        <div class="finance-content">
          @if (error) {
            <p role="alert">{{ error }}</p>
            <app-p-button buttonText="ניסיון חוזר" [disabled]="busy" (onButtonClicked)="refresh()" />
          } @else {
            <div class="finance-transit" role="status"><i aria-hidden="true"></i><h2>פותחים את החיבור…</h2></div>
          }
        </div>
      </section>
    } @else if (isMailProvider && (state.authorization === 'started' || mailStep === 'success')) {
      <section class="mail-demo" dir="rtl" [attr.data-provider]="state.provider" [attr.data-step]="mailStep"
        [class.mail-demo-bridge]="mailStep === 'handoff' || mailStep === 'success'" aria-labelledby="mail-demo-title">
        <header class="mail-demo-header">
          <span>{{ mailStep === 'handoff' || mailStep === 'success' ? 'Composio' : mailProviderName }}</span>
          <span class="mail-demo-label">הדגמת Keepintax</span>
        </header>
        <div class="mail-demo-body">
          <div class="mail-demo-heading">
            @if (mailStep === 'handoff' || mailStep === 'success') {
              <div class="mail-demo-marks" aria-hidden="true">
                <span><i class="pi pi-link"></i></span>
                <i [class]="mailStep === 'success' ? 'pi pi-check-circle' : 'pi pi-arrow-left'"></i>
                <span><img [src]="'assets/owner-onboarding/' + state.provider + '.svg'" alt="" /></span>
              </div>
            }
            @switch (mailStep) {
              @case ('handoff') {
                <h2 id="mail-demo-title">חיבור {{ mailProviderName }} דרך Composio</h2>
                <p>בשלב הבא בוחרים תיבת {{ mailProviderName }} לדוגמה.</p>
              }
              @case ('account') {
                <h2 id="mail-demo-title">בחירת תיבת {{ mailProviderName }} לדוגמה</h2>
                <p>בחרו תיבה כדי להמשיך ל־Composio.</p>
              }
              @case ('confirm') {
                <h2 id="mail-demo-title">המשך ל־Composio עם התיבה שנבחרה</h2>
              }
              @case ('permissions') {
                <h2 id="mail-demo-title">אישור גישה לתיבת הדמו</h2>
              }
              @case ('success') {
                <h2 id="mail-demo-title" role="status">{{ mailProviderName }} התחבר בהצלחה</h2>
                <p>אפשר לחזור ל־Keepintax ולהמשיך בתהליך.</p>
              }
            }
            @if ((mailStep === 'confirm' || mailStep === 'permissions') && mailMailboxEmail) {
              <div class="mail-demo-address"><i class="pi pi-user" aria-hidden="true"></i><bdi>{{ mailMailboxEmail }}</bdi></div>
            }
          </div>
          @switch (mailStep) {
            @case ('account') {
              <div class="mail-demo-options" aria-label="תיבות לדוגמה">
                @for (mailbox of choices.mailboxes; track mailbox.key) {
                  <app-p-button [buttonText]="mailbox.email" icon="pi pi-envelope" iconPosition="right" variant="text"
                    [disabled]="busy" (onButtonClicked)="chooseMailMailbox(mailbox.key)" />
                } @empty {
                  <p>אין תיבות זמינות להדגמה.</p>
                }
              </div>
            }
            @case ('confirm') {
              <div class="mail-demo-review">
                <p>בדקו שזו התיבה שרציתם לחבר לפני שתמשיכו לאישור ההרשאות.</p>
              </div>
            }
            @case ('permissions') {
              <div class="mail-demo-review">
                <div class="mail-demo-permission">
                  <i class="pi pi-file" aria-hidden="true"></i>
                  <div><strong>איסוף מסמכים מתיבת הדוגמה</strong><p>Keepintax תוכל להציג מסמכים שנאספו במהלך ההדגמה.</p></div>
                </div>
              </div>
            }
          }
        </div>
        <footer class="mail-demo-actions">
          @switch (mailStep) {
            @case ('handoff') {
              <app-p-button buttonText="המשך לבחירת תיבה" [disabled]="busy" (onButtonClicked)="mailStep = 'account'" />
            }
            @case ('confirm') {
              <app-p-button buttonText="המשך להרשאות" [disabled]="busy" (onButtonClicked)="mailStep = 'permissions'" />
              <app-p-button buttonText="בחירת תיבה אחרת" variant="outlined" [disabled]="busy" (onButtonClicked)="mailStep = 'account'" />
            }
            @case ('permissions') {
              <app-p-button [buttonText]="'אישור וחיבור ' + mailProviderName" [isLoading]="busy"
                [disabled]="busy || !mailMailboxEmail" (onButtonClicked)="approveMail()" />
              <app-p-button buttonText="חזרה" variant="outlined" [disabled]="busy" (onButtonClicked)="mailStep = 'confirm'" />
            }
            @case ('success') {
              <app-p-button buttonText="חזרה ל־Keepintax" [disabled]="busy" (onButtonClicked)="returnToHost()" />
            }
          }
          @if (mailStep !== 'success') {
            <app-p-button buttonText="ביטול החיבור" variant="text" [disabled]="busy" (onButtonClicked)="cancelMail()" />
            <details>
              <summary>אפשרויות בדיקה</summary>
              <app-p-button buttonText="הדגם תקלה" variant="text" [disabled]="busy" (onButtonClicked)="outcome('failure')" />
            </details>
          }
        </footer>
      </section>
      @if (state.origin !== 'onboarding' && state.authorization === 'verified') {
        <section dir="rtl" aria-label="איסוף מסמכים לתרגול">
          <ng-container *ngTemplateOutlet="mailCollection" />
        </section>
      }
    } @else {
    <section dir="rtl" aria-labelledby="demo-provider-title">
      <h2 id="demo-provider-title">ספק סינתטי — הדמיה ב־DEV בלבד</h2>
      <p>אין כאן גישה לבנק, לכרטיס אשראי או למייל אמיתי. אימות וייבוא מוצגים כמצבים נפרדים.</p>
      <p role="alert" *ngIf="error">{{ error }}</p>
      <p aria-live="polite" *ngIf="state">אימות: {{state.authorization}} · זמינות: {{state.availability}} · איסוף: {{state.imported}}</p>
      <div *ngIf="state?.origin !== 'onboarding' && state?.provider !== 'bank' && state?.authorization === 'verified'">
        <ng-container *ngTemplateOutlet="mailCollection" />
      </div>
      <div class="actions">
        <app-p-button buttonText="בדוק מצב מהשרת" [disabled]="busy" (onButtonClicked)="refresh()" />
        <app-p-button buttonText="חזור למסך שממנו יצאתי" [disabled]="busy || !state" (onButtonClicked)="returnToHost()" />
      </div>
    </section>
    }
    <ng-template #mailCollection>
        <p>החיבור לבדו אינו אוסף מסמכים. בחרו טווח והתחילו איסוף במפורש.</p>
        <app-input-text labelText="מתאריך (YYYY-MM-DD)" [value]="from" (onInputText)="from=$event" />
        <app-input-text labelText="עד תאריך (YYYY-MM-DD)" [value]="to" (onInputText)="to=$event" />
        <div class="actions">
          <app-p-button buttonText="התחל איסוף ממתין" [disabled]="busy" (onButtonClicked)="collect('running')" />
          <app-p-button buttonText="השלם איסוף / נסה שוב" [disabled]="busy" (onButtonClicked)="collect('completed')" />
          <app-p-button buttonText="הדגם תוצאה ריקה" [disabled]="busy" (onButtonClicked)="collect('empty')" />
          <app-p-button buttonText="הדגם תקלה באיסוף" [disabled]="busy" (onButtonClicked)="collect('failed')" />
        </div>
    </ng-template>`,
  styleUrls: ['./onboarding-webinar-flow.scss', './onboarding-mail-demo.scss'],
  styles: [`section{max-width:52rem;margin:1.5rem auto;padding:1.5rem;border:1px solid #ddd;border-radius:1rem}.actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-block:1rem}`],
})
export class OnboardingDemoProviderComponent implements OnChanges, OnDestroy {
  @Input() attemptId = '';
  @Input({required:true}) ownerUid = '';
  @Input() apiRoot = environment.apiUrl;
  /** Host maps this server-derived enum to its own current route, never a callback query. */
  @Output() returned = new EventEmitter<'onboarding-connections'|'settings-connections'>();
  state: any = null; choices: any = {}; selection: string[] = []; mailboxKey = '';
  mailStep: MailStep = 'handoff';
  bankStep: BankStep = 'intro';
  readonly demoIdentity = '000000000';
  bankSourceMenu = false;
  bankAccountKind = 'פרטי';
  bankDemoIdValid = false;
  bankConsent = false;
  private bankTimer?: ReturnType<typeof setTimeout>;
  bankProvider: BankProvider = 'bank';
  readonly durations = ['יום אחד', '3 חודשים', '6 חודשים', 'שנה'];
  bankDuration = 'שנה';
  providerSelection: string[] = [];

  from = '2026-11-01'; to = '2026-11-30'; busy = false; error = ''; private revision=0;
  constructor(private readonly http: HttpClient) {}
  ngOnChanges() { clearTimeout(this.bankTimer);this.revision++;this.busy=false;this.state=null;this.choices={};this.selection=[];this.mailboxKey='';this.mailStep='handoff';this.bankStep='intro';this.bankSourceMenu=false;this.bankDemoIdValid=false;this.bankConsent=false;this.providerSelection=[]; if(this.attemptId) void this.refresh(); }
  ngOnDestroy(): void {
    this.revision++;
    clearTimeout(this.bankTimer);
  }

  private path(suffix='') { return `${this.apiRoot.replace(/\/$/,'')}/demo-data/onboarding/connections/${encodeURIComponent(this.attemptId)}${suffix}`; }
  async refresh() {
    await this.run(async()=>Promise.all([
      firstValueFrom(this.http.get(this.path())),firstValueFrom(this.http.get(this.path('/choices'))),
    ]),([state,choices])=>{this.state=state;this.choices=choices;if(state.authorization!=='started'||this.bankStep==='intro')this.selection=[...(state.selection||[])];if(!this.isMailProvider||state.authorization!=='started'||this.mailStep==='handoff')this.mailboxKey=state.mailboxKey||'';
      if (state.provider === 'bank' && state.authorization === 'started' && this.bankStep === 'intro') {
        this.showBankTransition('intro', 'sources');
      }
    });
  }
  get bankAccountKinds(): string[] {
    return this.bankProvider === 'bank' ? ['פרטי', 'עוסק פטור / מורשה', 'תאגיד'] : ['פרטי', 'תאגיד'];
  }

  get bankDestination(): 'feezback' | BankProvider {
    return this.bankStep === 'verify' || this.bankStep === 'items' || this.bankStep === 'review'
      ? this.bankProvider : 'feezback';
  }

  showBankTransition(step: 'intro' | 'handoff' | 'returning', next: BankStep): void {
    const revision = this.revision;
    clearTimeout(this.bankTimer);
    if (step === 'handoff') this.bankDemoIdValid = false;
    this.bankStep = step;
    this.bankTimer = setTimeout(() => {
      if (revision === this.revision && this.bankStep === step) this.bankStep = next;
    }, 850);
  }

  async cancelBankDemo(): Promise<void> {
    const revision = this.revision;
    await this.outcome('cancel');
    if (revision === this.revision && this.state?.authorization === 'canceled') this.returnToHost();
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
    this.bankAccountKind = 'פרטי';
    this.bankDuration = 'שנה';
    this.bankDemoIdValid = false;
    this.bankConsent = false;
    this.providerSelection = this.providerSources.map(source => source.sourceName)
      .filter(name => this.selection.includes(name));
    this.bankStep = 'identity';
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
    this.showBankTransition('returning', 'finish');
  }

  async finishBankDemo(): Promise<void> {
    if (!this.selection.length || this.busy) return;
    const revision = this.revision;
    await this.outcome('success');
    if (revision === this.revision && this.state?.authorization === 'verified') this.returnToHost();
  }

  get isMailProvider(): boolean {
    return this.state?.provider === 'gmail' || this.state?.provider === 'outlook';
  }

  get mailProviderName(): string {
    return this.state?.provider === 'outlook' ? 'Outlook' : 'Gmail';
  }

  get mailMailboxEmail(): string | undefined {
    return this.choices.mailboxes?.find((mailbox: { key: string; email: string }) =>
      mailbox.key === this.mailboxKey
    )?.email;
  }

  chooseMailMailbox(key: string): void {
    this.mailboxKey = key;
    this.mailStep = 'confirm';
  }

  async approveMail(): Promise<void> {
    if (this.busy || !this.mailMailboxEmail) return;
    const revision = this.revision;
    await this.outcome('success');
    if (revision === this.revision && this.state?.authorization === 'verified') this.mailStep = 'success';
  }

  async cancelMail(): Promise<void> {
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
