import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Injectable, effect, inject, signal, computed, untracked } from "@angular/core";
import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { MyAgentService } from "../../components/my-agent/my-agent.service";
import { IntegrationsService, MailActivity } from "../../services/integrations.service";
import {
  SyncStatusService,
  isPreviousPullResult,
} from "../../services/sync-status.service";
import { DemoAttempt, DemoConnections, DemoProgress, isWebinarOwner, OnboardingDemoConnector } from "../onboarding-demo-provider/onboarding-demo-connector.service";
import { environment } from "src/environments/environment";
type MailStartFailure = "connection" | "access" | "request" | "conflict" | "service";

function mailStartFailure(error: unknown): MailStartFailure {
  if (!(error instanceof HttpErrorResponse)) return "service";
  if (error.status === 0) return "connection";
  if ([401, 403].includes(error.status)) return "access";
  if (error.status === 400) return "request";
  if (error.status === 409) return "conflict";
  return "service";
}

export interface SetupCollectionJob {
  key: string;
  label: string;
  kind: "bank" | "mail";
  state: "running" | "success" | "partial" | "failed" | "pending";
  demoAttemptId?: string;
  progress?: DemoProgress;
  baselineReady?: boolean;
  knownRunIds?: string[];
  previousRunId?: string | null;
  integrationId?: number;
  startedAt: string;
  sawRunning?: boolean;
  mailStartFailure?: MailStartFailure;
  runId?: string;
  retryOnboarding?: boolean;
  mailPhase?: "queued" | "searching" | "processing" | "retrying" | "delayed" | "stopping";
  mailActivity?:MailActivity;
  mailError?: string;
  reviewOnly?: boolean;
}
/** Navigation-independent progress, scoped to the authenticated owner and this tab. */
@Injectable({ providedIn: "root" })
export class SetupCollectionService {
  private readonly agent = inject(MyAgentService);
  private readonly sync = inject(SyncStatusService);
  private readonly mail = inject(IntegrationsService);
  private readonly demo = inject(OnboardingDemoConnector);
  private readonly http = inject(HttpClient);
  // The setup host continues result polling while Home is already visible.
  readonly savingForHome = signal<{owner: string; business: string} | null>(null);
  readonly jobs = signal<SetupCollectionJob[]>([]);
  readonly retainedMailRunIds = signal<string[]>([]);
  readonly starting = signal(false);
  private owner: string | null = null;
  private synthetic = false;
  private revision = 0;
  private demoBankOnly = false;
  private demoDispatch = false;
  private demoMailOnly = false;
  private timer?: ReturnType<typeof setInterval>;
  private readonly queuedMail = signal(false);
  private readonly startingMail = signal(false);
  readonly awaitingMailRun = computed(() => this.startingMail() || this.queuedMail() ||
    this.jobs().some(job => this.mailInProgress(job) && !job.runId));
  readonly mailActive = computed(() => this.awaitingMailRun() ||
    this.jobs().some((job) => job.kind === "mail" && this.mailInProgress(job)));
  readonly mailRetryable = computed(() => !this.mailActive() &&
    !this.jobs().some(job => job.kind === "mail" && job.state === "success"));
  readonly mailStartFailureMessage = computed(() => {
    const failure = this.jobs().find(job => job.kind === "mail" && job.state === "failed" && job.mailStartFailure)?.mailStartFailure;
    if (!failure) return null;
    return ({
      connection: "לא הצלחנו להגיע לשרת כדי להתחיל את המשיכה.",
      access: "בקשת המשיכה נדחתה בגלל הרשאות. בדקו את חיבור המייל.",
      request: "פרטי המשיכה לא התקבלו. בדקו את חשבון המייל ואת הגדרות הקליטה.",
      conflict: "המשיכה לא נפתחה בגלל מצב הייבוא הנוכחי. בדקו את הסטטוס בהגדרות המייל.",
      service: "השרת לא הצליח להתחיל את המשיכה.",
    } satisfies Record<MailStartFailure, string>)[failure];
  });
  private mailInProgress(job: SetupCollectionJob): boolean {
    return job.kind === "mail" && (job.state === "running" || job.state === "pending");
  }
  private classifyAfterBank = false;
  private checking = false;
  private ticks = 0;
  constructor() {
    this.mail.runActivityChanges?.pipe(takeUntilDestroyed()).subscribe(({runId,activity})=>{
      const job=this.jobs().find(job=>job.kind==='mail' && job.runId===runId);
      if(!job || !this.owner || !this.valid(this.owner))return;
      const terminal=['STOPPED','CANCELLED'].includes(activity.phase);
      this.update(job.key,{mailActivity:activity,state:terminal?'failed':'pending',mailPhase:activity.phase==='STOPPING'?'stopping':'queued',mailError:activity.phase==='CANCELLED'?'USER_STOPPED':activity.phase==='STOPPED'?'WAIT_TIMEOUT':undefined});
      this.poll();
    });
    effect(() => {
      const owner = this.agent.context();
      untracked(() => this.bind(owner));
    });
  }
  resetForOwner(owner: string) {
    if (owner !== this.owner || owner !== this.agent.context()) return;
    if (this.timer) clearInterval(this.timer);
    this.revision++;
    this.savingForHome.set(null);
    this.classifyAfterBank=false;
    this.jobs.set([]); this.starting.set(false); this.queuedMail.set(false); this.startingMail.set(false); this.save();
  }
  private bind(owner: string | null) {
    if (owner === this.owner) return;
    if (this.timer) clearInterval(this.timer);
    this.revision++;
    this.synthetic = isWebinarOwner(owner);
    this.owner = owner;
    this.savingForHome.set(null);
    this.retainedMailRunIds.set([]);
    if (owner) {
      try {
        const ids: unknown = JSON.parse(localStorage.getItem("keepintax.home.mail-runs:" + owner) ?? "[]");
        if (Array.isArray(ids)) this.retainedMailRunIds.set(ids.filter((id): id is string => typeof id === "string"));
      } catch {}
    }
    this.classifyAfterBank = false;
    this.queuedMail.set(false);
    this.startingMail.set(false);
    this.jobs.set([]);
    this.starting.set(false);
    this.ticks = 0;
    if (!owner) return;
    try {
      const saved = JSON.parse(
        sessionStorage.getItem("keepintax.setup.collection:" + owner) || "null"
      );
      if (saved?.owner === owner && Array.isArray(saved.jobs)) {
        this.synthetic = isWebinarOwner(owner) || !!saved.synthetic;
        if (this.synthetic) {
          if (saved.synthetic && (saved.starting || saved.queuedMail ||
              saved.jobs.some((j: SetupCollectionJob) => j.state === "running"))) {
            this.demoDispatch = !!saved.demoDispatch;
            this.demoBankOnly = !!saved.bankOnly;
            this.demoMailOnly = !!saved.mailOnly;
            this.queuedMail.set(!!saved.queuedMail);
            this.resumeDemo(owner, saved.jobs);
          } else if (saved.synthetic && saved.jobs.length) {
            void this.restoreCompletedDemo(owner, this.revision, saved.jobs);
          }
          return;
        }
        this.jobs.set(saved.jobs);
        if (saved.jobs.some((j: SetupCollectionJob) => j.state === "running" || this.mailInProgress(j)))
          this.poll();
      }
    } catch {}
    if (isWebinarOwner(owner)) void this.restoreCompletedDemo(owner, this.revision, []);
    if(!this.synthetic && !this.mailActive() && this.retainedMailRunIds().length)void this.restoreRetainedMail(owner);
  }
  updateDemoMatches(owner: string, matched: number, total: number) {
    if (!this.synthetic || !this.valid(owner) || this.active()) return;
    if (!this.jobs().some(job => job.kind === 'mail' && job.progress?.total === total &&
        (job.progress.matched !== matched || job.progress.review !== total - matched))) return;
    this.jobs.update(rows => rows.map(job => job.kind === 'mail' && job.progress?.total === total
      ? {...job, progress:{...job.progress, matched, review:total - matched}} : job));
    this.save();
  }

  // Attempt totals describe intake. Manual links and later bank imports change
  // the current count without rewriting historical mailbox attempts.
  private async refreshDemoMatches(owner: string, revision: number) {
    if (!this.valid(owner) || revision !== this.revision ||
        !this.jobs().some(j => j.kind === 'mail' && j.state === 'success' && j.progress?.total)) return;
    try {
      const result = await firstValueFrom(this.http.get<{documents:{matched:string|null}[]}>(
        environment.apiUrl + 'demo-data/onboarding/documents'));
      if (revision !== this.revision) return;
      this.updateDemoMatches(owner, result.documents.filter(d => !!d.matched).length, result.documents.length);
    } catch {
      // Never use an older import total as a claim about current matches.
      if (this.valid(owner) && revision === this.revision && !this.active())
        this.jobs.update(jobs => jobs.map(j => j.kind === 'mail' ? {...j, progress:undefined} : j));
    }
  }

  private async restoreRetainedMail(owner:string) {
    const retained=new Set(this.retainedMailRunIds());
    try {
      const status=await firstValueFrom(this.mail.getGmailSyncStatus());
      if(!this.valid(owner) || this.mailActive())return;
      const restored:SetupCollectionJob[]=(status.runs??[]).filter(run=>retained.has(run.id)).map(run=>{
        const phase=run.activity?.phase;
        const terminal=phase==='STOPPED' || phase==='CANCELLED';
        const active=phase ? !['STOPPED','CANCELLED','COMPLETE'].includes(phase) : ['RUNNING','RETRY'].includes(run.pull_state) || ['RUNNING','WAITING'].includes(run.processing_state);
        return {key:'mail:'+run.integrationId,kind:'mail',label:status.accounts.find(account=>account.id===run.integrationId)?.accountEmail || 'תיבת מייל',integrationId:run.integrationId,runId:run.id,startedAt:run.startedAt || new Date().toISOString(),mailActivity:run.activity,reviewOnly:run.pull_state==='COMPLETE' && run.processing_state==='ATTENTION',mailError:phase==='CANCELLED'?'USER_STOPPED':phase==='STOPPED'?'WAIT_TIMEOUT':run.error_code || undefined,state:terminal?'failed':active?'pending':run.pull_state==='FAILED'||run.scan_state==='FAILED'?'failed':run.pull_state==='PARTIAL'||run.processing_state==='ATTENTION'?'partial':'success'};
      });
      if(!restored.length)return;
      this.jobs.update(jobs=>[...jobs.filter(job=>job.kind!=='mail'),...restored]);this.save();this.poll();
    } catch { /* The retained Home results remain available; never start a new pull on a read failure. */ }
  }
  private valid(owner: string) {
    return this.owner === owner && this.agent.context() === owner;
  }
  private save() {
    const runIds = [...new Set(this.jobs().flatMap(job => job.kind === "mail" && job.runId ? [job.runId] : []))];
    if (this.owner && runIds.length) {
      this.retainedMailRunIds.set(runIds);
      try { localStorage.setItem("keepintax.home.mail-runs:" + this.owner, JSON.stringify(runIds)); } catch {}
    }
    if (this.owner)
      try {
        sessionStorage.setItem(
          "keepintax.setup.collection:" + this.owner,
          JSON.stringify({
            owner: this.owner,
            synthetic: this.synthetic,
            starting: this.starting(),
            queuedMail: this.queuedMail(),
            bankOnly: this.demoBankOnly,
            demoDispatch: this.demoDispatch,
            mailOnly: this.demoMailOnly,
            jobs: this.jobs(),
          })
        );
      } catch {}
  }
  private update(key: string, change: Partial<SetupCollectionJob>) {
    this.jobs.update((rows) =>
      rows.map((j) => (j.key === key ? { ...j, ...change } : j))
    );
    this.save();
  }
  active() {
    return this.starting() || this.jobs().some((j) => j.state === "running");
  }
  summary() {
    return this.active()
      ? "איסוף הנתונים מתבצע ברקע"
      : this.jobs().some((j) => j.state === "failed")
      ? "איסוף הנתונים לא הושלם"
      : this.jobs().some((j) => j.state === "partial")
      ? "איסוף הנתונים הושלם חלקית"
      : this.jobs().some((j) => j.state === "pending")
      ? "ממתינים לאישור השלמת האיסוף"
      : "איסוף הנתונים הושלם";
  }
  attention() {
    return this.jobs().some(
      (j) =>
        j.state === "failed" || j.state === "partial" || j.state === "pending"
    );
  }
  label(state: SetupCollectionJob["state"]) {
    return {
      running: "האיסוף מתבצע",
      success: "האיסוף הושלם",
      partial: "הושלם חלקית — נדרשת בדיקה",
      failed: "האיסוף לא הושלם — אפשר לנסות שוב",
      pending: "עדיין אין אישור להשלמת האיסוף",
    }[state];
  }
  /** Starts the isolated demo or development experiment pull. */
  async startBankForClassification(owner: string, synthetic: boolean): Promise<void> {
    if (owner !== this.agent.context()) return;
    this.bind(owner);
    this.classifyAfterBank = !synthetic;
    await this.start(owner, synthetic, true, false, synthetic);
  }
  async start(
    owner: string,
    synthetic: boolean,
    bankOnly = false,
    mailOnly = false,
    demoDispatch = false
  ) {
    if (owner !== this.agent.context()) return;
    this.bind(owner);
    if (!this.valid(owner)) return;
    if (isWebinarOwner(owner) && !synthetic) return;
    if (this.starting() || this.jobs().some((j) => j.state === "running")) {
      if (!bankOnly) {
        this.queuedMail.set(true);
        this.save();
      }
      return;
    }
    const bank = this.jobs().find((j) => j.kind === "bank");
    const reuseBank = mailOnly || (!bankOnly && bank?.state === "success" && !this.jobs().some(j => j.kind === "bank" && j.state === "failed"));
    const revision = this.revision;
    this.synthetic = synthetic;
    this.demoBankOnly = bankOnly;
    this.demoDispatch = demoDispatch;
    this.demoMailOnly = reuseBank;
    this.starting.set(true);
    this.startingMail.set(!bankOnly);
    const startedAt = new Date().toISOString();
    if (reuseBank) this.jobs.update(rows => rows.filter(job => job.kind === "bank"));
    else
      this.jobs.set([
        ...(synthetic && bankOnly ? this.jobs().filter(j => j.kind === 'mail') : []),
        {
          key: "bank",
          kind: "bank",
          label: "תנועות בנק וכרטיסי אשראי",
          state: "running",
          startedAt,
        },
      ]);
    this.save();
    try {
      if (synthetic) {
        await this.runDemo(owner, revision);
        return;
      }
      // Run independent providers separately; one failure must not prevent another import.
      await Promise.allSettled([
        (async () => {
          if (reuseBank) return;
          try {
            const run = await firstValueFrom(
              this.sync.triggerFreshFullSync(() => this.valid(owner))
            );
            if (this.valid(owner))
              this.update("bank", {
                previousRunId: run.previousRunId,
                baselineReady: true,
              });
          } catch {
            if (this.valid(owner)) this.update("bank", { state: "failed" });
          }
        })(),
        (async () => {
          if (bankOnly) return;
          try {
            const status = await firstValueFrom(this.mail.getGmailSyncStatus());
            if (!this.valid(owner)) return;
            for (const account of status.accounts.filter((a) => a.connected)) {
              if (!this.valid(owner)) return;
              const key = "mail:" + account.id;
              this.jobs.update((rows) => [
                ...rows,
                {
                  key,
                  kind: "mail",
                  label: account.accountEmail || "תיבת מייל",
                  state: "running",
                  mailPhase: "queued",
                  // A reload before the POST resolves must recheck coverage too.
                  retryOnboarding: true,
                  integrationId: account.id,
                  knownRunIds: (status.runs || []).filter(r=>r.integrationId!==account.id ||
                    (r.pull_state==='COMPLETE' && r.processing_state==='COMPLETE') ||
                    r.pull_state==='FAILED' || r.scan_state==='FAILED').map(r=>r.id),
                  sawRunning: account.lastSyncStatus==='RUNNING',
                  startedAt,
                },
              ]);
              this.save();
              await this.requestMailbox(owner, revision, key, account.id);
            }
          } catch (error) {
            if (this.valid(owner)) {
              this.jobs.update((rows) => [
                ...rows,
                {
                  key: "mail-status",
                  kind: "mail",
                  label: "בדיקת תיבות המייל",
                  state: "failed",
                  mailStartFailure: mailStartFailure(error),
                  startedAt,
                },
              ]);
              this.save();
            }
          }
        })(),
      ]);
    } finally {
      if (this.valid(owner) && revision === this.revision) {
        this.starting.set(false);
        this.startingMail.set(false);
        this.save();
        if (synthetic) {
          if (bankOnly && !this.queuedMail()) void this.refreshDemoMatches(owner, revision);
          this.drainMail(owner);
        } else this.poll();
      }
    }
  }

  private drainMail(owner: string) {
    if (!this.queuedMail()) return;
    this.queuedMail.set(false);
    void this.start(owner, true, false, true);
  }

  // Never display stale results from a pre-reset tab, even for the same owner.
  private async restoreCompletedDemo(owner: string, revision: number, saved: SetupCollectionJob[]) {
    try {
      const current = await this.demo.current() as DemoConnections;
      if (!this.valid(owner) || revision !== this.revision || this.starting() || this.jobs().length) return;
      const jobs: SetupCollectionJob[] = [];
      if (!saved.length) {
        // A newly opened demo tab can display an earlier successful import.
        for (const mailbox of current.mailboxes) {
          const attempt = [...current.attempts].reverse().find(a => a.provider === mailbox.provider &&
            a.mailboxKey === mailbox.mailboxKey && a.authorization === 'verified');
          if (attempt?.origin === 'onboarding' && attempt.imported === 'running') {
            // Reuse the existing resume path with just this verified demo mailbox.
            this.demoMailOnly = true;
            this.demoBankOnly = this.demoDispatch = false;
            this.resumeDemo(owner, [{key:'mail:' + attempt.id, kind:'mail', demoAttemptId:attempt.id,
              startedAt:new Date().toISOString(), state:'running', label:'Gmail'}]);
            return;
          }
          if (attempt?.imported === 'completed') saved.push({key:'mail:' + attempt.id, kind:'mail', demoAttemptId:attempt.id,
            startedAt:new Date().toISOString(), state:'success', label:attempt.provider === 'gmail' ? 'Gmail' : 'Outlook'});
        }
      }
      for (const job of saved) {
        const attempt = current.attempts.find(a => a.id === job.demoAttemptId && a.authorization === 'verified');
        if (attempt && ['completed', 'empty', 'failed'].includes(attempt.imported)) {
          jobs.push({...job, state: attempt.imported === 'failed' ? 'failed' : 'success', progress: attempt.progress});
        }
      }
      this.jobs.set(jobs);
      await this.refreshDemoMatches(owner, revision);
    } catch { /* No cached counts without a server-confirmed attempt. */ }
  }

  private resumeDemo(owner: string, saved: SetupCollectionJob[]) {
    const revision = this.revision;
    this.starting.set(true);
    this.startingMail.set(!this.demoBankOnly);
    void this.runDemo(owner, revision, saved).finally(() => {
      if (!this.valid(owner) || revision !== this.revision) return;
      this.starting.set(false);
      this.startingMail.set(false);
      this.save();
      if (!this.queuedMail()) void this.refreshDemoMatches(owner, revision);
      this.drainMail(owner);
    });
  }

  /** Resume only persisted attempt IDs. A stale tab must never advance a new generation. */
  private async runDemo(owner: string, revision: number, saved?: SetupCollectionJob[]) {
    const live = () => this.valid(owner) && this.revision === revision;
    const startedAt = new Date().toISOString();
    let data: DemoConnections;
    try {
      data = await this.demo.current() as DemoConnections;
      if (!live()) return;
      if (!data?.synthetic || !Array.isArray(data.attempts)) throw Error('NO_DEMO_SESSION');
    } catch (error) {
      if (live()) this.jobs.set([{
        key: this.demoMailOnly ? 'mail-status' : 'bank',
        kind: this.demoMailOnly ? 'mail' : 'bank', startedAt, label: 'בדיקת חיבורים',
        state: 'failed', mailStartFailure: mailStartFailure(error),
      }]);
      return;
    }
    const attempts = [...data.attempts].reverse().filter(a => a.authorization === 'verified');
    const selected: DemoAttempt[] = [];
    if (!this.demoMailOnly) selected.push(...attempts.filter(a => a.provider === 'bank').reverse());
    if (!this.demoBankOnly) {
      for (const mailbox of data.mailboxes) {
        const attempt = attempts.find(a => a.provider === mailbox.provider && a.mailboxKey === mailbox.mailboxKey);
        if (attempt) selected.push(attempt);
      }
    }
    const jobs: SetupCollectionJob[] = [];
    for (const attempt of selected) {
      if (saved && !saved.some(job => job.demoAttemptId === attempt.id)) continue;
      const banking = attempt.provider === 'bank';
      jobs.push({
        key: (banking ? 'bank:' : 'mail:') + attempt.id, kind: banking ? 'bank' : 'mail',
        label: banking ? 'תנועות בנק וכרטיסי אשראי' : attempt.provider === 'gmail' ? 'Gmail' : 'Outlook',
        startedAt, state: ['completed','empty'].includes(attempt.imported) ? 'success' : 'running',
        demoAttemptId: attempt.id, progress: attempt.progress,
      });
    }
    if (!this.demoMailOnly && !jobs.some(j => j.kind === 'bank')) {
      jobs.push({key:'bank', kind:'bank', label:'תנועות בנק וכרטיסי אשראי', startedAt, state:'failed'});
    }
    if (!this.demoBankOnly && !jobs.some(j => j.kind === 'mail')) {
      jobs.push({key:'mail-status', kind:'mail', label:'בדיקת תיבות המייל', startedAt, state:'failed'});
    }
    const retained = (saved ?? this.jobs()).filter(j => (this.demoMailOnly ? j.kind === 'bank' :
      this.demoBankOnly && j.kind === 'mail') && attempts.some(a => a.id === j.demoAttemptId));
    this.jobs.set([...retained, ...jobs]);
    this.save();
    for (const job of jobs) {
      if (!job.demoAttemptId || job.state !== 'running' || !live()) continue;
      const route = job.kind === 'bank' ? 'connections' : 'mailboxes';
      const showBatch = job.kind === 'mail' &&
        selected.some(a => a.id === job.demoAttemptId && a.origin === 'onboarding');
      const url = environment.apiUrl + 'demo-data/onboarding/' + route + '/' +
        encodeURIComponent(job.demoAttemptId) + '/collect';
      try {
        while (live()) {
          const result = await firstValueFrom(this.http.post<DemoAttempt>(url, {}));
          if (!live()) return;
          const running = result.imported === 'running';
          const success = result.imported === 'completed' || result.imported === 'empty';
          this.update(job.key, {
            state: running ? 'running' : success ? 'success' : 'failed',
            progress: result.progress,
            mailPhase: job.kind === 'mail' && running ? 'processing' : undefined,
          });
          if (!running) break;
          // Give Home time to show the new receipts before the next four arrive.
          await new Promise<void>(resolve => setTimeout(resolve, showBatch ? 1900 : 700));
        }
      } catch (error) {
        if (live()) this.update(job.key, { state: 'failed', mailStartFailure: mailStartFailure(error) });
      }
    }
    if (saved && live() && this.demoDispatch && jobs.length && this.jobs().filter(j => j.kind === 'bank').every(j => j.state === 'success')) {
      try { await this.agent.start(); }
      catch { if (live()) this.update(jobs[0].key, {state:'failed'}); }
    }
  }
  async retryHomeMail(owner: string) {
    if (!this.valid(owner)) return;
    if (this.synthetic || isWebinarOwner(owner)) {
      await this.start(owner, true, false, true);
      return;
    }
    const status = await firstValueFrom(this.mail.getGmailSyncStatus());
    if (!this.valid(owner)) return;
    const account = status.accounts.find(a => a.connected);
    if (!account) throw new Error('NO_CONNECTED_MAILBOX');
    await firstValueFrom(this.mail.startRecentMailboxImport(account.id, 'retry-onboarding'));
  }

  private async requestMailbox(owner: string, revision: number, key: string, id: number) {
    if (!this.valid(owner) || revision !== this.revision) return;
    try {
      const result = await firstValueFrom(this.mail.startRecentMailboxImport(id, true));
      if (!this.valid(owner) || revision !== this.revision) return;
      this.update(key, {
        runId: result.runId,
        retryOnboarding: result.retryOnboarding,
        state: result.reused && result.completed ? 'success' : 'running',
        mailPhase: 'queued',
        mailActivity: undefined,
      });
    } catch (error) {
      if (this.valid(owner) && revision === this.revision)
        this.update(key, { state: 'failed', mailStartFailure: mailStartFailure(error) });
    }
  }

  private poll() {
    if (this.timer) clearInterval(this.timer);
    this.ticks = 0;
    if (this.synthetic || !this.jobs().some((j) => j.state === "running" || this.mailInProgress(j)))
      return;
    this.timer = setInterval(() => {
      if (++this.ticks === 121) {
        this.jobs.update(rows => rows.map(job => job.kind === "bank" && job.state === "running"
          ? { ...job, state: "pending" } : job));
        this.save();
        if (!this.mailActive()) {
          clearInterval(this.timer);
          return;
        }
      }
      void this.check();
    }, 4000);
    void this.check();
  }
  private checkInFlight?:Promise<void>;
  check():Promise<void> {
    if(this.checkInFlight)return this.checkInFlight;
    const task=this.checkOnce();this.checkInFlight=task;
    const clear=()=>{if(this.checkInFlight===task)this.checkInFlight=undefined;};
    void task.then(clear,clear);
    return task;
  }
  private async checkOnce() {
    const owner = this.owner;
    if (!owner || this.checking || !this.valid(owner)) return;
    this.checking = true;
    const revision = this.revision;
    try {
      const bank = this.jobs().find(
        (j) => j.kind === "bank" && ["running", "pending"].includes(j.state)
      );
      if (bank && bank.baselineReady && !this.synthetic) {
        const response = await firstValueFrom(this.sync.getSyncResponse());
        if (
          this.valid(owner) &&
          response &&
          !isPreviousPullResult(response.fullSync, bank.previousRunId)
        ) {
          const stage = response.fullSync;
          if (stage.processStatus === "failed")
            this.update(bank.key, { state: "failed" });
          else if (stage.processStatus === "completed")
            this.update(bank.key, {
              state:
                stage.resultStatus === "partial_success"
                  ? "partial"
                  : stage.resultStatus === "failed"
                  ? "failed"
                  : "success",
            });
        }
      }
      if (this.classifyAfterBank && this.valid(owner)) {
        const current = this.jobs().find(job => job.kind === 'bank');
        if (current && ['success','partial','failed'].includes(current.state)) {
          this.classifyAfterBank = false;
          if (current.state !== 'failed') await this.agent.start();
        }
      }
      if (
        !this.synthetic &&
        this.jobs().some(
          (j) => j.kind === "mail" && ["running", "pending"].includes(j.state)
        )
      ) {
        const status = await firstValueFrom(this.mail.getGmailSyncStatus()).catch(() => null);
        if (!this.valid(owner) || revision !== this.revision) return;
        if (!status) {
          for (const job of this.jobs().filter(job => this.mailInProgress(job))) {
            this.update(job.key, { state: "pending" });
          }
          return;
        }
        for (const job of this.jobs().filter(
          (j) => j.integrationId && this.mailInProgress(j)
        )) {
          const account = status.accounts.find(
            (a) => a.id === job.integrationId
          );
          // An unrelated pull must never satisfy this job, even if it just completed.
          if (job.retryOnboarding && !job.runId) {
            if (this.startingMail()) continue;
            if (!account?.connected) {
              this.update(job.key, {state: 'failed', mailError: 'EMAIL_RECONNECT_REQUIRED'});
            } else if (!status.runs?.some(run => run.integrationId === job.integrationId &&
                (run.pull_state === 'RUNNING' || run.pull_state === 'RETRY'))) {
              await this.requestMailbox(owner, revision, job.key, job.integrationId!);
              if (!this.valid(owner) || revision !== this.revision) return;
            }
            continue;
          }
          const freshRun = status.runs?.find(run => run.integrationId === job.integrationId &&
            (job.runId ? run.id === job.runId : !job.knownRunIds?.includes(run.id)));
          if (freshRun) {
            const { scan_state: scan, pull_state: pull, processing_state: processing, error_code: error } = freshRun;
            const activity=freshRun.activity;
            this.update(job.key,{runId:freshRun.id,mailActivity:activity});
            if(activity && activity.phase!=='COMPLETE' && activity.phase!=='ACTIVE') {
              const terminal=['STOPPED','CANCELLED'].includes(activity.phase);
              this.update(job.key,{state:terminal?'failed':'pending',mailPhase:activity.phase==='DELAYED'?'delayed':activity.phase==='STOPPING'?'stopping':'queued',mailError:activity.phase==='CANCELLED'?'USER_STOPPED':activity.phase==='STOPPED'?'WAIT_TIMEOUT':undefined});
              continue;
            }

            const active = pull === "RUNNING" || pull === "RETRY" || processing === "RUNNING" || processing === "WAITING";
            const failed = scan === "FAILED" || pull === "FAILED" || (pull === "PARTIAL" && scan !== "DONE" && !!error);
            const mailPhase = pull === "RETRY" ? "retrying" : pull === "RUNNING"
              ? (scan === "READY" ? "queued" : "searching") : "processing";
            if (["USER_CANCELLED","USER_STOPPED","WAIT_TIMEOUT"].includes(error || "")) {
              this.update(job.key, { state: "failed", mailError: error });
            } else if (active) {
              this.update(job.key, { state: "running", mailPhase, runId: freshRun.id });
            } else if (failed) {
              this.update(job.key, { state: "failed", mailError: error || undefined });
            } else if (pull === "PARTIAL" || processing === "ATTENTION") {
              this.update(job.key, { state: "partial", reviewOnly: pull === "COMPLETE" && processing === "ATTENTION" });
            } else if (pull === "COMPLETE" && processing === "COMPLETE") {
              if (job.retryOnboarding) {
                await this.requestMailbox(owner, revision, job.key, job.integrationId!);
                if (!this.valid(owner) || revision !== this.revision) return;
              } else this.update(job.key, { state: "success" });
            }
            continue;
          }
          if (!account || !account.connected) {
            this.update(job.key, { state: "failed", mailError: "EMAIL_RECONNECT_REQUIRED" });
          } else if (job.runId) {
            this.update(job.key, { state: "pending" });
          } else if (account.lastSyncStatus === "RUNNING") {
            this.update(job.key, { state: "running", mailPhase: "searching", sawRunning: true });
          } else if (account.lastSyncStatus === "SUCCESS" &&
            ((account.lastSuccessfulSyncAt || "") >= job.startedAt || job.sawRunning)) {
            this.update(job.key, { state: "success" });
          } else if (account.lastSyncStatus === "ERROR" && job.sawRunning) {
            this.update(job.key, { state: "failed", mailError: account.lastSyncError || undefined });
          } else {
            this.update(job.key, { state: "running" });
          }
        }
      }
    } catch {
      /* A failed status read is not proof that the provider job failed. */
    } finally {
      this.checking = false;
      if (this.queuedMail() && !this.jobs().some(j => j.state === "running" || this.mailInProgress(j))) {
        this.queuedMail.set(false);
        void this.start(owner, this.synthetic, false, true);
      }

      if (!this.jobs().some(j => j.state === "running" || this.mailInProgress(j)) && this.timer)
        clearInterval(this.timer);
    }
  }
}
