import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from 'src/environments/environment';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { SetupCollectionService } from '../agent-setup/setup-collection.service';
import { DemoAttempt, DemoConnections, isWebinarOwner, OnboardingDemoConnector } from './onboarding-demo-connector.service';

interface DocumentRow {
  id: string;
  supplier: string;
  date: string;
  amount: number;
  matched: string | null;
  candidates: {id:string; date:string; amount:number; merchant:string}[];
  status: 'matched' | 'review' | 'unpaid' | 'waiting';
}
interface Review { documents: DocumentRow[]; generation: number }

@Component({
  standalone: true,
  selector: 'app-webinar-connections',
  imports: [ButtonComponent, CurrencyPipe, DatePipe],
  template: `
    @if (error()) {
      <p role="alert">{{error()}}</p>
      <app-p-button buttonText="ניסיון חוזר" [buttonColor]="color.BLACK" [disabled]="busy()" (onButtonClicked)="reload()" />
    }
    @if (connections(); as data) {
      @if (bank()) {
        <h3>חשבונות וכרטיסים מחוברים</h3>
        @for (name of sources(); track name) {
          <p><i class="pi pi-check-circle"></i> {{name.length > 4 ? 'חשבון' : 'כרטיס'}} <bdi>•••• {{name.slice(-4)}}</bdi> מחובר</p>
        } @empty { <p>טרם חוברו מקורות.</p> }
        <app-p-button [buttonText]="sources().length ? 'חיבור מקור נוסף' : 'חיבור בנק וכרטיסים'" [disabled]="locked()" (onButtonClicked)="connect('bank')" />
      } @else {
        <h3>חיבור תיבות מייל</h3>
        @for (box of data.mailboxes; track box.id) {
          <p><i class="pi pi-check-circle"></i> {{box.provider === 'gmail' ? 'Gmail' : 'Outlook'}} · {{box.mailboxKey === 'primary' ? 'תיבה ראשית' : 'תיבה נוספת'}} מחוברת</p>
        } @empty { <p>טרם חוברו תיבות מייל.</p> }
        <div class="actions">
          <app-p-button buttonText="חיבור Gmail" [buttonColor]="color.BLACK" [disabled]="locked()" (onButtonClicked)="connect('gmail')" />
          <app-p-button buttonText="חיבור Outlook" [buttonColor]="color.BLACK" [disabled]="locked()" (onButtonClicked)="connect('outlook')" />
        </div>
      }
      @if (bank() ? sources().length : data.mailboxes.length) {
        <app-p-button [buttonText]="bank() ? 'איסוף תנועות' : 'איסוף מסמכים'" [buttonSize]="size.AUTO"
          [buttonColor]="color.BLACK" [disabled]="locked()" (onButtonClicked)="collect()" />
      }
      @for (job of jobs(); track job.key) {
        <div role="status">
          {{job.label}} · {{collection.label(job.state)}}
          @if (job.progress; as p) {
            <span>{{p.completed}} מתוך {{p.total}}</span>
            @if (job.kind === 'mail') { <span> · {{p.matched}} התאמות · {{p.review}} לבדיקה</span> }
            @if (p.total > 0) { <progress [attr.aria-label]="job.label" [value]="p.completed" [max]="p.total"></progress> }
          }
        </div>
      }
      @if (!bank() && review(); as results) {
        <h3>מסמכים מהתיבה · {{results.documents.length}}</h3>
        @for (row of sorted(); track row.id) {
          <article>
            <div><strong>{{row.supplier}}</strong> · {{row.date | date:'dd.MM.yyyy'}} · <bdi>{{row.amount | currency:'ILS':'symbol':'1.0-2'}}</bdi></div>
            <div>{{labels[row.status]}}</div>
            <div class="actions">
              <app-p-button buttonText="לצפייה במסמך" [buttonColor]="color.BLACK" [buttonSize]="size.AUTO" [disabled]="busy()" (onButtonClicked)="preview(row)" />
              @if (row.status === 'review') {
                @for (candidate of row.candidates; track candidate.id) {
                  <app-p-button [buttonText]="'שיוך לתנועה מ־' + (candidate.date | date:'dd.MM.yyyy') + ' · ' + candidate.merchant"
                    [buttonSize]="size.AUTO" [buttonColor]="color.BLACK" [disabled]="locked()"
                    (onButtonClicked)="match(row, candidate.id)" />
                }
              }
            </div>
          </article>
        } @empty { <p>המסמכים יוצגו לאחר האיסוף.</p> }
      }
    } @else if (!error()) { <p role="status">טוענים את מצב החיבורים…</p> }
  `,
  styles: [`
    :host {display:grid;gap:12px;min-width:0}
    .actions {display:flex;flex-wrap:wrap;gap:10px}
    article {display:grid;gap:8px;padding-block:14px;border-top:1px solid #dce8ea}
    progress {display:block;width:100%;accent-color:#23846d}
    h3,p {margin:0}
  `],
})
export class WebinarConnectionsComponent {
  readonly bank = input(false);
  readonly color = ButtonColor;
  readonly size = ButtonSize;
  readonly labels = {matched:'שויך לתנועה', review:'ממתין לבחירת תנועה', unpaid:'טרם שולם', waiting:'ממתין לתנועה מתאימה'};
  readonly collection = inject(SetupCollectionService);
  private readonly agent = inject(MyAgentService);
  private readonly demo = inject(OnboardingDemoConnector);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly base = environment.apiUrl + 'demo-data/onboarding/documents';
  private serial = 0;
  readonly connections = signal<DemoConnections | null>(null);
  readonly review = signal<Review | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  private readonly collecting = computed(() => this.collection.active());
  readonly locked = computed(() => this.busy() || this.collecting());
  readonly jobs = computed(() => this.collection.jobs().filter(j => j.demoAttemptId && j.kind === (this.bank() ? 'bank' : 'mail')));
  readonly sources = computed(() => [...new Set(this.connections()?.attempts
    .filter(a => a.authorization === 'verified' && a.provider === 'bank').flatMap(a => a.selection ?? []))]);
  readonly sorted = computed(() => [...(this.review()?.documents ?? [])].sort((a,b) =>
    Number(a.status === 'matched') - Number(b.status === 'matched')));

  constructor() {
    effect(onCleanup => {
      const owner = this.agent.context();
      const bank = this.bank();
      const active = this.collecting();
      onCleanup(() => this.serial++);
      untracked(() => {
        this.connections.set(null);
        this.review.set(null);
        this.busy.set(false);
        this.error.set('');
        if (!isWebinarOwner(owner)) this.error.set('יש להיכנס מחדש דרך פאנל הניהול.');
        else void this.reload(bank || active);
      });
    });
  }

  async reload(skipReview = this.bank()) {
    const owner = this.agent.context();
    if (!isWebinarOwner(owner)) return;
    const serial = ++this.serial;
    this.error.set('');
    try {
      const data = await this.demo.current() as DemoConnections;
      if (owner !== this.agent.context() || serial !== this.serial) return;
      if (!data?.synthetic) throw Error('UNVERIFIED_OWNER');
      this.connections.set(data);
      if (!skipReview && data.mailboxes.length) {
        const review = await firstValueFrom(this.http.get<Review>(this.base));
        if (owner === this.agent.context() && serial === this.serial) {
          this.review.set(review);
          this.collection.updateDemoMatches(owner, review.documents.filter(d => !!d.matched).length, review.documents.length);
        }
      } else this.review.set(null);
    } catch {
      if (owner === this.agent.context() && serial === this.serial) {
        this.connections.set(null);
        this.review.set(null);
        this.error.set('לא ניתן לטעון את החיבורים. נסו להיכנס מחדש.');
      }
    }
  }

  async connect(provider: DemoAttempt['provider']) {
    const data = this.connections(), owner = this.agent.context(), serial = this.serial;
    if (this.locked() || !data || !isWebinarOwner(owner)) return;
    this.busy.set(true);
    try {
      const {id} = await this.demo.begin(provider, 'settings', data.businessNumber);
      if (owner === this.agent.context() && serial === this.serial)
        await this.router.navigateByUrl('/agent/demo-connection/' + encodeURIComponent(id));
    } catch {
      if (serial === this.serial) this.error.set('לא ניתן לפתוח את החיבור.');
    } finally { if (serial === this.serial) this.busy.set(false); }
  }

  collect() {
    const owner = this.agent.context();
    if (!this.locked() && isWebinarOwner(owner) && this.connections())
      void this.collection.start(owner, true, this.bank(), !this.bank());
  }

  async match(row: DocumentRow, externalId: string) {
    const review = this.review(), owner = this.agent.context(), serial = this.serial;
    if (this.locked() || !isWebinarOwner(owner) || !review?.documents.includes(row) ||
        row.status !== 'review' || !row.candidates.some(c => c.id === externalId)) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post(this.base + '/' + encodeURIComponent(row.id) + '/match',
        {externalId, generation:review.generation}));
      if (owner === this.agent.context() && serial === this.serial) {
        this.review.set(null);
        this.busy.set(false);
        await this.reload();
      }
    } catch {
      if (serial === this.serial) this.error.set('השיוך לא נשמר. יש לרענן את רשימת המסמכים.');
    } finally { if (serial === this.serial) this.busy.set(false); }
  }

  async preview(row: DocumentRow) {
    const owner = this.agent.context(), serial = this.serial;
    if (this.busy() || !isWebinarOwner(owner) || !this.review()?.documents.includes(row)) return;
    const tab = window.open('about:blank', '_blank');
    if (!tab) { this.error.set('יש לאפשר פתיחה של טאב חדש לצפייה במסמך.'); return; }
    tab.opener = null;
    try {
      const pdf = await firstValueFrom(this.http.get(this.base + '/' + encodeURIComponent(row.id) + '/pdf', {responseType:'blob'}));
      if (owner !== this.agent.context() || serial !== this.serial || tab.closed) { tab.close(); return; }
      const url = URL.createObjectURL(new Blob([pdf], {type:'application/pdf'}));
      tab.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      tab.close();
      if (serial === this.serial) this.error.set('לא ניתן לפתוח את המסמך.');
    }
  }
}
