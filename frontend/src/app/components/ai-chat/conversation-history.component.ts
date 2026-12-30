import { Component, effect, inject, signal, input, untracked } from '@angular/core';
import { InputTextComponent } from '../input-text/input-text.component';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { firstValueFrom } from 'rxjs';
import { take } from 'rxjs/operators';
import { Router } from '@angular/router';
import { environment } from 'src/environments/environment';
import { MyAgentService } from '../my-agent/my-agent.service';
import { AiChatService } from './ai-chat.service';
import { ConversationNameComponent } from './conversation-name.component';
import {
  ConversationStore,
  ConversationRow,
  ConversationScope,
  conversationLabel,
} from './conversation-store.service';
import { ButtonComponent } from '../button/button.component';
import { ButtonSize } from '../button/button.enum';
@Component({
  selector: 'app-conversation-history',
  standalone: true,
  imports: [InputTextComponent, ConversationNameComponent, ButtonComponent],
  template: `<section dir="rtl" aria-label="היסטוריית שיחות">
    <h3>שיחות אחרונות</h3>
    @if(!access.context()){
    <p>היסטוריית השיחות זמינה בחשבון האישי בלבד.</p>
    } @else {
    <app-input-text
      class="conversation-search"
      customStyle="square-border"
      ariaLabel="חיפוש לפי שם השיחה"
      placeholder="חיפוש לפי שם השיחה"
      [value]="query"
      [disabled]="!!busy()"
      (onInputText)="search($event)"
    />
    @if(businessNumber() && !singleBusiness()){
    <app-p-button
      [buttonText]="unassigned() ? 'חזרה לשיחות העסק' : 'שיחות ללא שיוך לעסק'"
      variant="text"
      [buttonSize]="small"
      [disabled]="!!busy()"
      (onButtonClicked)="toggleScope()"
    />
    } @if(error()){<app-p-button
      buttonText="רענון שיחות"
      [buttonSize]="small"
      variant="text"
      [disabled]="loading() || !!busy()"
      (onButtonClicked)="load()"
    />} @if(loading()){
    <p role="status">טוען שיחות…</p>
    } @if(error()){
    <p role="alert">{{ error() }}</p>
    } @for(row of rows();track row.id){
    <article>
      <app-conversation-name
        [title]="label(row)"
        [conversationId]="row.id"
        [rename]="rename"
        [disabled]="!!busy()"
      />
      <div class="actions">
        <app-p-button
          buttonText="פתיחת שיחה"
          [buttonSize]="small"
          variant="text"
          [disabled]="!!busy()"
          (onButtonClicked)="open(row.id)"
        />
        <app-p-button
          buttonText="מחיקת שיחה"
          icon="pi pi-trash"
          [iconOnly]="true"
          [buttonSize]="small"
          variant="text"
          [disabled]="!!busy()"
          (onButtonClicked)="confirming.set(row.id)"
        />
      </div>
      @if(confirming()===row.id){
      <div class="confirmation" role="group" aria-label="אישור מחיקת שיחה">
        <p>למחוק את השיחה ואת ההודעות שלה? הזיכרונות שהסוכן שמר יישארו.</p>
        <app-p-button
          buttonText="מחיקה"
          [buttonSize]="small"
          [isLoading]="busy() === row.id"
          [disabled]="!!busy()"
          (onButtonClicked)="remove(row.id)"
        />
        <app-p-button
          buttonText="ביטול"
          [buttonSize]="small"
          variant="text"
          [disabled]="!!busy()"
          (onButtonClicked)="confirming.set(null)"
        />
      </div>
      }
    </article>
    } @empty { @if(!loading()&&!error()){
    <p>{{ query.trim() ? 'לא נמצאו שיחות מתאימות.' : 'אין עדיין שיחות שמורות.' }}</p>
    } } }
  </section>`,
  styles: [
    `
      h3 {
        margin: 0 0 14px;
        font-size: 16px;
      }
      .conversation-search {
        display: block;
        width: min(100%, 340px);
        margin-bottom: 12px;
      }
      :host ::ng-deep .conversation-search input {
        width: 100%;
        min-width: 0;
        min-height: 40px;
        box-sizing: border-box;
      }
      .actions {
        margin-inline-start: auto;
      }
      article {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 12px 0;
        border-bottom: 1px solid var(--night-line, #eee);
      }
      app-conversation-name {
        flex: 1;
        min-width: 160px;
      }
      .actions {
        display: flex;
        align-items: center;
      }
      .confirmation {
        width: 100%;
        background: var(--night-soft, #f6f7f8);
        padding: 12px;
        border-radius: 8px;
      }
      [role='alert'] {
        color: var(--night-red, #a42727);
      }
      @media (max-width: 768px) {
        article {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          align-items: start;
        }
        app-conversation-name {
          width: 100%;
          min-width: 0;
        }
        .confirmation {
          box-sizing: border-box;
        }
      }
    `,
  ],
})
export class ConversationHistoryComponent {
  readonly businessNumber = input('');
  readonly singleBusiness = input(false);
  readonly unassigned = signal(false);
  query = '';
  private timer?: ReturnType<typeof setTimeout>;
  readonly access = inject(MyAgentService);
  private readonly auth = inject(AngularFireAuth);
  private readonly store = inject(ConversationStore);
  private readonly panel = inject(AiChatService);
  private readonly router = inject(Router);
  readonly small = ButtonSize.AUTO;
  readonly label = conversationLabel;
  readonly rows = signal<ConversationRow[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly confirming = signal<string | null>(null);
  readonly busy = signal<string | null>(null);
  private scope: ConversationScope | null = null;
  private generation = 0;
  constructor() {
    effect(
      (onCleanup) => {
        const owner = this.access.context();
        this.businessNumber();
        this.singleBusiness();
        clearTimeout(this.timer);
        this.query = '';
        this.unassigned.set(false);
        ++this.generation;
        this.scope = null;
        this.rows.set([]);
        this.error.set('');
        this.confirming.set(null);
        this.busy.set(null);
        this.loading.set(false);
        if (owner) untracked(() => void this.load());
        const sub = this.store.changes.subscribe(() => {
          if (this.scope && !this.busy()) void this.load();
        });
        onCleanup(() => sub.unsubscribe());
      },
      { allowSignalWrites: true }
    );
  }
  search(value: string) {
    clearTimeout(this.timer);
    ++this.generation;
    this.query = value;
    this.confirming.set(null);
    this.rows.set([]);
    this.loading.set(true);
    this.error.set('');
    if (value.trim().length > 200) {
      this.loading.set(false);
      this.error.set('אפשר לחפש עד 200 תווים.');
      return;
    }
    this.timer = setTimeout(() => void this.load(), 300);
  }
  toggleScope() {
    clearTimeout(this.timer);
    this.query = '';
    this.unassigned.update((value) => !value);
    this.rows.set([]);
    this.confirming.set(null);
    void this.load();
  }
  ngOnDestroy() {
    clearTimeout(this.timer);
    ++this.generation;
    this.scope = null;
  }
  private matches(row: ConversationRow) {
    return row.hasMessages !== false &&
      this.label(row).toLowerCase().includes(this.query.trim().toLowerCase());
  }
  async load() {
    const owner = this.access.context();
    if (!owner || this.query.trim().length > 200) return;
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      const auth = {
        token: async () => await firstValueFrom(this.auth.idToken.pipe(take(1))),
        clientId: () => null,
      };
      const { callDevAgentFunction } = await import('../../pages/dev-agent/dev-agent-chat');
      const session = await callDevAgentFunction(environment.apiUrl, auth, 'readAgentSession', {});
      if (generation !== this.generation || owner !== this.access.context()) return;
      const scope: ConversationScope = {
        apiUrl: environment.apiUrl,
        auth,
        context: { agentUserId: (session as { userId: string }).userId, clientId: null },
      };
      const rows = await this.store.list(scope, {
        business: this.unassigned() ? undefined : this.businessNumber() || undefined,
        unassigned: this.unassigned() || this.singleBusiness(),
        words: this.query.trim() || undefined,
      });
      if (generation !== this.generation || owner !== this.access.context()) return;
      this.scope = scope;
      this.rows.set(rows.filter((row) => this.matches(row)));
    } catch {
      if (generation === this.generation) this.error.set('לא ניתן לטעון את השיחות. אפשר לנסות שוב.');
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  readonly rename = async (id: string, name: string) => {
    const scope = this.scope,
      owner = this.access.context();
    if (!scope || !owner) throw Error('OWNER_REQUIRED');
    await this.store.rename(scope, id, name);
    if (owner === this.access.context() && scope === this.scope)
      this.rows.update((rows) => rows.map((row) => (row.id === id ? { ...row, name } : row)).filter((row) => this.matches(row)));
  };
  open(id: string) {
    if (!this.scope || !this.access.context() || this.busy()) return;
    if (this.panel.owner()) this.panel.openConversation(id);
    else void this.router.navigate(['/agent/chat'], { queryParams: { chat: id } });
  }
  async remove(id: string) {
    const scope = this.scope,
      owner = this.access.context();
    if (!scope || !owner || this.busy()) return;
    this.busy.set(id);
    this.error.set('');
    try {
      await this.store.remove(scope, id);
      if (scope === this.scope && owner === this.access.context()) {
        this.rows.update((rows) => rows.filter((row) => row.id !== id));
        this.confirming.set(null);
      }
    } catch {
      if (scope === this.scope) this.error.set('לא ניתן למחוק את השיחה. אפשר לנסות שוב.');
    } finally {
      if (scope === this.scope) this.busy.set(null);
    }
  }
}
