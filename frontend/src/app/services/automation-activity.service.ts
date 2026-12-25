import { SyncStatusService } from './sync-status.service';
import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Subscription, timeout } from 'rxjs';
import { environment } from 'src/environments/environment';
import { MyAgentService } from '../components/my-agent/my-agent.service';
import { SetupCollectionService } from '../pages/agent-setup/setup-collection.service';

export interface Run {
  id: number;
  business: string;
  kind: 'import' | 'match' | 'classify';
  state: 'running' | 'done' | 'failed';
  completed: number;
  total: number;
}
export interface Snapshot {
  events: Run[];
  questions: { business: string; count: number }[];
}
export interface Notice {
  key: string;
  title: string;
  lines: string[];
  busy: boolean;
  attention: boolean;
  business: string;
  questions: number;
}
const waitingMail = 'ממתינים להמשך קליטת המסמכים מהמייל';
const empty = (): Snapshot => ({ events: [], questions: [] });

export function summarizeActivity(
  events: Run[],
  business: string,
  questions: number,
  mail: string
): Notice | null {
  const current = events.filter((e) => e.business === business);
  const pending = current.filter((e) => e.state === 'running');
  const done = current.filter((e) => e.state === 'done');
  const incoming = done.filter((e) => e.kind === 'import').reduce((n, e) => n + e.total, 0);
  const classified = done.filter((e) => e.kind !== 'match').reduce((n, e) => n + e.completed, 0);
  const matched = done.filter((e) => e.kind === 'match').reduce((n, e) => n + e.completed, 0);
  const lastMatch = done.find((e) => e.kind === 'match');
  const waiting = !!lastMatch && lastMatch.total > lastMatch.completed;
  const busy = !!pending.length || (!!mail && mail !== waitingMail);
  const failed = current.some((e) => e.state === 'failed');
  const lines: string[] = [];
  if (incoming) lines.push(incoming === 1 ? 'הגיעה תנועה חדשה' : 'הגיעו ' + incoming + ' תנועות חדשות');
  const work = pending.filter((e) => e.kind === 'classify').reduce((n, e) => n + e.total, 0);
  if (work)
    lines.push(work === 1 ? 'מסווגים הוצאה אחת באופן אוטומטי' : 'מסווגים ' + work + ' הוצאות באופן אוטומטי');
  if (pending.some((e) => e.kind === 'match'))
    lines.push(incoming ? 'בודקים גם מסמכים שהמתינו להתאמה' : 'מחפשים תנועות מתאימות למסמכים');
  if (mail) lines.push(mail);
  if (classified) lines.push(classified === 1 ? 'סווגה הוצאה אחת' : 'סווגו ' + classified + ' הוצאות');
  if (matched) lines.push(matched === 1 ? 'מסמך אחד הותאם לתנועה' : matched + ' מסמכים הותאמו לתנועות');
  if (waiting && !busy) lines.push('נבדוק שוב מסמכים ללא התאמה כשיגיעו תנועות נוספות');
  if (failed) lines.push('חלק מהבדיקות לא הושלמו');
  if (questions)
    lines.unshift(
      questions === 1 ? 'נשארה שאלה אחת לסיום הסיווג' : 'נשארו ' + questions + ' שאלות לסיום הסיווג'
    );
  if (!lines.length) return null;
  return {
    business,
    title: lines[0],
    lines: lines.slice(1),
    busy,
    questions,
    attention: failed || waiting || mail === waitingMail,
    key: JSON.stringify([business, current.map((r) => [r.id, r.state]), questions, mail]),
  };
}

@Injectable({ providedIn: 'root' })
export class AutomationActivityService {
  private readonly http = inject(HttpClient);
  private readonly sync = inject(SyncStatusService);
  private readonly agent = inject(MyAgentService);
  private readonly collection = inject(SetupCollectionService);
  private readonly bound = signal('');
  private readonly snapshot = signal<Snapshot>(empty());
  private readonly expired = signal<string[]>([]);
  readonly dismissed = signal('');
  readonly expanded = signal(false);
  readonly current = computed(() =>
    this.bound() && this.bound() === this.agent.setupOwnerContext() ? this.snapshot() : empty()
  );
  readonly mail = computed(() => {
    if (!this.agent.onboardingContext() || !this.collection.mailActive()) return '';
    const jobs = this.collection.jobs().filter((j) => j.kind === 'mail');
    if (jobs.some((j) => j.mailPhase === 'processing')) return 'מכינים את המסמכים שנמצאו במייל';
    if (jobs.some((j) => ['WAITING', 'DELAYED', 'STOPPING'].includes(j.mailActivity?.phase || '')))
      return waitingMail;
    return 'מחפשים מסמכים במייל';
  });
  readonly latest = computed(() => {
    const { events, questions } = this.current();
    const visible = events.filter((e) => !this.expired().includes(e.id + ':' + e.state));
    return (
      visible.find((e) => e.state === 'running')?.business ||
      visible[0]?.business ||
      questions[0]?.business ||
      ''
    );
  });

  notice(business: string, mail = this.mail()) {
    const { events, questions } = this.current();
    const count = this.agent.onboardingContext()
      ? questions.find((q) => q.business === business)?.count || 0
      : 0;
    return summarizeActivity(
      events.filter((e) => !this.expired().includes(e.id + ':' + e.state)),
      business,
      count,
      mail
    );
  }

  // The application shell owns the subscription, so a route change never restarts a run.
  connect(owner: string) {
    this.bound.set(owner);
    this.snapshot.set(empty());
    this.expired.set([]);
    this.dismissed.set('');
    this.expanded.set(false);
    let timer: ReturnType<typeof setTimeout>;
    let expire: ReturnType<typeof setTimeout>;
    let sub: Subscription;
    let first = true;
    const poll = () => {
      if (document.hidden) return;
      sub = this.http
        .get<Snapshot>(environment.apiUrl + 'transactions/automation-activity')
        .pipe(timeout(10000))
        .subscribe({
          next: (data) => {
            if (owner !== this.agent.setupOwnerContext()) return;
            const running = data.events.some((e) => e.state === 'running');
            const changed = JSON.stringify(data.events) !== JSON.stringify(this.snapshot().events);
            if (changed || first) {
              clearTimeout(expire);
              const keys = data.events.map((e) => e.id + ':' + e.state);
              this.expired.update((old) => old.filter((k) => keys.includes(k)));
              if (!running && keys.length) expire = setTimeout(() => this.expired.set(keys), 6000);
            }
            this.snapshot.set(data);
            timer = setTimeout(poll, running || first || this.mail() ? 3000 : 15000);
            first = false;
          },
          error: () => {
            this.snapshot.set(empty());
            timer = setTimeout(poll, 30000);
          },
        });
    };
    const resume = () => {
      clearTimeout(timer);
      sub?.unsubscribe();
      if (!document.hidden) poll();
    };
    const updates = this.sync.activityChanged.subscribe(() => {
      if (!sub || sub.closed) resume();
    });
    document.addEventListener('visibilitychange', resume);
    poll();
    return () => {
      clearTimeout(timer);
      clearTimeout(expire);
      sub?.unsubscribe();
      updates.unsubscribe();
      document.removeEventListener('visibilitychange', resume);
      this.bound.set('');
      this.snapshot.set(empty());
    };
  }
}
