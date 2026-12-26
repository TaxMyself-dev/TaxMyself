import { CommonModule, formatDate } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, inject, input, LOCALE_ID, NgZone, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DialogModule } from 'primeng/dialog';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { TransactionCacheService } from '../../services/transaction-cache.service';
import { SetupDictationComponent } from '../agent-setup/setup-dictation.component';
import { AgentVoice } from '../dev-agent/agent-voice';
import { TransactionsService } from '../transactions/transactions.page.service';

interface QuestionTransaction {
  id: string;
  date: string;
  amount: number;
  currency: string;
  account: string;
  note?: string;
}
interface Question extends QuestionTransaction {
  version: string;
  merchant: string;
  transactions?: QuestionTransaction[];
  question: string;
  draft: string;
  rounds: number;
}
interface Batch {
  run: string;
  total: number;
  pending: number;
  business: number;
  private: number;
  waiting: number;
}
interface Status {
  count: number;
  drafts: number;
  active: boolean;
  paused: boolean;
  batch: Batch | null;
  items?: Question[];
  cursor?: string;
}

@Component({
  selector: 'app-continuation',
  standalone: true,
  imports: [CommonModule, FormsModule, DialogModule, ButtonComponent, RouterLink, SetupDictationComponent],
  templateUrl: './continuation.component.html',
  styleUrls: ['./continuation.component.scss'],
})
export class ContinuationComponent implements OnInit, OnDestroy {
  readonly owner = input.required<string>();
  readonly business = input.required<string>();
  readonly name = input<string>();
  readonly compact = input(false);
  readonly color = ButtonColor;
  readonly size = ButtonSize;
  readonly voice = new AgentVoice();
  private readonly zone = inject(NgZone);
  private readonly locale = inject(LOCALE_ID);
  private readonly http = inject(HttpClient);
  private readonly agent = inject(MyAgentService);
  private readonly cache = inject(TransactionCacheService);
  private readonly transactions = inject(TransactionsService);
  private readonly url = environment.apiUrl + 'api/agent-automation/continuation';
  readonly status = signal<Status | null>(null);
  readonly busy = signal(false);
  readonly saving = signal(false);
  readonly visible = signal(false);
  readonly expanded = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly disconnected = signal(false);
  readonly conflict = signal(false);
  items: Question[] = [];
  index = 0;
  confirmSkip = false;
  private destroyed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private debounce?: ReturnType<typeof setTimeout>;
  private request = 0;
  private dirty = new Set<Question>();
  private writes: Promise<void> = Promise.resolve();
  private get params() {
    return { business: this.business() };
  }
  get current() {
    return this.items[this.index];
  }
  get payments() {
    const question = this.current;
    if (!question) return [];
    const transactions = question.transactions?.length ? question.transactions : [question];
    const rows = transactions.map((transaction) => {
      const day = formatDate(transaction.date, 'dd.MM.yyyy', this.locale);
      const account = transaction.account?.trim() || 'אמצעי תשלום לא ידוע';
      const description = this.shortDescription(transaction.note, question.merchant);
      const key = JSON.stringify([transaction.amount, transaction.currency, day, account]);
      const { id, amount, currency, date } = transaction;
      return { id, amount, currency, date, day, account, description, key };
    });
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.key, (counts.get(row.key) ?? 0) + 1);
    const showDescriptions = new Set(rows.map((row) => row.description?.toLowerCase())).size > 1;
    return rows.map((row) => ({
      ...row,
      description: showDescriptions ? row.description : undefined,
      time: (counts.get(row.key) ?? 0) > 1 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(row.date)
        ? formatDate(row.date, 'HH:mm', this.locale)
        : undefined,
    }));
  }

  private shortDescription(note: string | undefined, merchant: string) {
    let description = note?.trim();
    if (!description) return undefined;
    if (description.startsWith('{')) {
      try {
        const details = JSON.parse(description);
        description = typeof details.dealDescription === 'string' ? details.dealDescription : undefined;
      } catch {
        return undefined;
      }
    }
    description = description?.replace(/\s+/g, ' ').trim();
    if (!description || description.length > 100 || /[{}\[\]]|["”]\s*:/u.test(description)) return undefined;
    if (description.toLowerCase() === merchant?.replace(/\s+/g, ' ').trim().toLowerCase()) return undefined;
    return description;
  }

  get answered() {
    return this.items.filter((q) => q.draft.trim()).length;
  }
  private live() {
    return !this.destroyed && this.agent.onboardingContext() === this.owner();
  }
  ngOnInit() {
    void this.refresh();
  }
  ngOnDestroy() {
    this.destroyed = true;
    clearTimeout(this.timer);
    clearTimeout(this.debounce);
    this.voice.cancel();
  }
  private async refresh(details = false) {
    clearTimeout(this.timer);
    const request = ++this.request;
    if (!this.live()) return;
    try {
      const next = await firstValueFrom(
        this.http
          .get<Status>(this.url, { params: { ...this.params, details: details ? '1' : '0' } })
          .pipe(timeout(15000))
      );
      if (!this.live() || request !== this.request) return;
      const old = this.status();
      this.status.set(next);
      this.disconnected.set(false);
      if (details) {
        this.expanded.set(false);
        this.items = next.items || [];
        this.index = Math.max(
          0,
          this.items.findIndex((i) => i.id === next.cursor)
        );
        this.dirty.clear();
        this.confirmSkip = false;
        this.conflict.set(false);
        this.visible.set(this.items.length > 0);
      }
      if (
        old &&
        ((old.active && !next.active) ||
          old.count !== next.count ||
          old.batch?.pending !== next.batch?.pending ||
          old.batch?.run !== next.batch?.run)
      ) {
        this.cache.invalidate(JSON.stringify([this.owner(), null, this.business()]));
        this.transactions.notifyClassificationChanged(this.owner());
        void this.agent.inbox(undefined, true).catch(() => undefined);
      }
    } catch {
      if (this.live() && request === this.request) {
        if (details) this.error.set('לא הצלחנו לטעון את השאלות. אפשר לנסות שוב.');
        else this.disconnected.set(true);
      }
    } finally {
      if (this.live() && request === this.request)
        this.timer = this.zone.runOutsideAngular(() =>
          setTimeout(
            () => this.zone.run(() => void this.refresh()),
            this.status()?.batch?.pending || this.status()?.active ? 4000 : 30000
          )
        );
    }
  }
  async open() {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await this.refresh(true);
    } finally {
      this.busy.set(false);
    }
  }
  inputText(value: string) {
    this.current.draft = value;
    this.confirmSkip = false;
    this.dirty.add(this.current);
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.persist(), 600);
  }
  // Serialize writes so rapid navigation cannot overwrite a newer answer.
  private persist(cursorOnly = false) {
    clearTimeout(this.debounce);
    const item = this.current ?? this.items[this.items.length - 1];
    if (cursorOnly && item) this.dirty.add(item);
    const cursor = item?.id || '';
    this.writes = this.writes.then(async () => {
      if (!this.live() || this.conflict()) return;
      if ([...this.dirty].some((q) => q.draft.length > 1500)) {
        this.error.set('יש לקצר את התשובה ל־1,500 תווים.');
        return;
      }
      this.saving.set(true);
      try {
        for (const q of [...this.dirty]) {
          if (!this.live()) return;
          const draft = q.draft;
          const result = await firstValueFrom(
            this.http
              .post<{ version: string }>(
                this.url + '/draft',
                { id: q.id, version: q.version, draft, cursor },
                { params: this.params }
              )
              .pipe(timeout(15000))
          );
          if (!this.live()) return;
          q.version = result.version;
          if (q.draft === draft) this.dirty.delete(q);
        }
        this.error.set('');
      } catch (err) {
        this.conflict.set(err instanceof HttpErrorResponse && err.status === 409);
        this.error.set(
          this.conflict()
            ? 'התנועה או הטיוטה השתנתה. אפשר להעתיק את התשובה ולרענן את השאלות.'
            : 'שמירת הטיוטה נכשלה. התשובה עדיין כאן. נסו שוב.'
        );
      } finally {
        this.saving.set(false);
      }
    });
    return this.writes;
  }
  move(step: number, skip = false) {
    if (this.busy() || this.voice.active || this.conflict()) return;
    if (!skip && (this.current?.draft.length || 0) > 1500) return;
    if (skip && this.current.draft.trim() && !this.confirmSkip) {
      this.confirmSkip = true;
      return;
    }
    if (skip) this.inputText('');
    this.confirmSkip = false;
    const old = this.current;
    this.expanded.set(false);
    this.index = Math.max(0, Math.min(this.items.length, this.index + step));
    this.voice.error.set(null);
    if (old) this.dirty.add(old);
    void this.persist();
  }
  // An explicit escape hatch after a failed save. X never silently discards input.
  discard() {
    if (this.busy() || !this.error()) return;
    this.voice.cancel();
    clearTimeout(this.debounce);
    this.dirty.clear();
    this.items = [];
    this.visible.set(false);
    this.conflict.set(false);
    this.error.set('');
    void this.refresh();
  }
  async close() {
    if (this.busy()) return;
    if (this.voice.state() === 'processing') return;
    if (this.voice.state() === 'recording') {
      await this.voice.finish();
      if (this.voice.error()) return;
    }
    this.voice.cancel();
    this.busy.set(true);
    try {
      await this.persist(true);
      if (!this.live() || this.dirty.size || this.conflict()) return;
      this.visible.set(false);
      this.items = [];
      void this.refresh();
    } finally {
      this.busy.set(false);
    }
  }
  async submit() {
    if (this.busy() || this.voice.active || !this.answered || this.conflict()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await this.persist();
      if (!this.live() || this.dirty.size || this.conflict()) return;
      const items = this.items.filter((q) => q.draft.trim()).map(({ id, version }) => ({ id, version }));
      const result = await firstValueFrom(
        this.http
          .post<{ run: string; queued: number; skipped: number }>(
            this.url + '/submit',
            { items },
            { params: this.params }
          )
          .pipe(timeout(30000))
      );
      if (!this.live()) return;
      this.visible.set(false);
      this.items = [];
      if (result.skipped) this.notice.set(result.skipped + ' שאלות השתנו ולא נשלחו שוב.');
      this.status.update((s) => ({
        ...s!,
        batch: {
          run: result.run,
          total: result.queued,
          pending: result.queued,
          business: 0,
          private: 0,
          waiting: 0,
        },
      }));
      void this.refresh();
    } catch (err) {
      if (!this.live()) return;
      this.conflict.set(
        err instanceof HttpErrorResponse &&
          err.status === 409 &&
          err.error?.message !== 'AUTOMATION_NOT_READY'
      );
      this.error.set(
        err instanceof HttpErrorResponse && err.error?.message === 'AUTOMATION_NOT_READY'
          ? 'כדי לשלוח יש להשלים את הגדרת הסוכן ולהפעיל סיווג אוטומטי.'
          : 'לא התקבל אישור לשליחה. בדקו את מצב התנועות ונסו שוב.'
      );
      void this.refresh();
    } finally {
      this.busy.set(false);
    }
  }
  async dictate() {
    if (this.voice.active) {
      if (this.voice.state() === 'recording') await this.voice.finish();
      else this.voice.cancel();
      return;
    }
    const q = this.current;
    const current = () => this.live() && this.visible() && q === this.current;
    await this.voice.start({
      locale: 'he',
      meter: true,
      current,
      key: async () => {
        const base = environment.apiUrl + 'api/agent/fn/';
        const session = await firstValueFrom(this.http.get<{ userId: string }>(base + 'readAgentSession'));
        if (!current() || !session?.userId) throw Error('Invalid session');
        const key = await firstValueFrom(
          this.http.post<string>(base + 'createAgentChatDictationKey', { userId: session.userId })
        );
        if (!current() || typeof key !== 'string' || !key) throw Error('Invalid dictation key');
        return key;
      },
      send: (text) => {
        if (current()) this.inputText([q.draft, text].filter(Boolean).join(' '));
      },
    });
  }
}
