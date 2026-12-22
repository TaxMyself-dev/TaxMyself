import { Injectable, effect, inject, signal, computed, untracked } from "@angular/core";
import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { MyAgentService } from "../../components/my-agent/my-agent.service";
import { IntegrationsService } from "../../services/integrations.service";
import {
  SyncStatusService,
  isPreviousPullResult,
} from "../../services/sync-status.service";
import { OnboardingDemoConnector } from "../onboarding-demo-provider/onboarding-demo-connector.service";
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
  baselineReady?: boolean;
  knownRunIds?: string[];
  previousRunId?: string | null;
  integrationId?: number;
  startedAt: string;
  sawRunning?: boolean;
  mailStartFailure?: MailStartFailure;
  runId?: string;
  mailPhase?: "queued" | "searching" | "processing" | "retrying";
  mailError?: string;
}
/** Navigation-independent progress, scoped to the authenticated owner and this tab. */
@Injectable({ providedIn: "root" })
export class SetupCollectionService {
  private readonly agent = inject(MyAgentService);
  private readonly sync = inject(SyncStatusService);
  private readonly mail = inject(IntegrationsService);
  private readonly demo = inject(OnboardingDemoConnector);
  private readonly http = inject(HttpClient);
  readonly jobs = signal<SetupCollectionJob[]>([]);
  readonly retainedMailRunIds = signal<string[]>([]);
  readonly starting = signal(false);
  private owner: string | null = null;
  private synthetic = false;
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
    effect(() => {
      const owner = this.agent.context();
      untracked(() => this.bind(owner));
    });
  }
  resetForOwner(owner: string) {
    if (owner !== this.owner || owner !== this.agent.context()) return;
    if (this.timer) clearInterval(this.timer);
    this.classifyAfterBank=false;
    this.jobs.set([]); this.starting.set(false); this.queuedMail.set(false); this.startingMail.set(false); this.save();
  }
  private bind(owner: string | null) {
    if (owner === this.owner) return;
    if (this.timer) clearInterval(this.timer);
    this.owner = owner;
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
        this.synthetic = !!saved.synthetic;
        this.jobs.set(saved.jobs);
        if (saved.jobs.some((j: SetupCollectionJob) => j.state === "running" || this.mailInProgress(j)))
          this.poll();
      }
    } catch {}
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
    await this.start(owner, synthetic, true);
  }
  async start(
    owner: string,
    synthetic: boolean,
    bankOnly = false,
    mailOnly = false
  ) {
    if (owner !== this.agent.context()) return;
    this.bind(owner);
    if (!this.valid(owner)) return;
    if (this.starting() || this.jobs().some((j) => j.state === "running")) {
      if (!bankOnly) this.queuedMail.set(true);
      return;
    }
    const bank = this.jobs().find((j) => j.kind === "bank");
    const reuseBank = mailOnly || (!bankOnly && bank?.state === "success");
    this.synthetic = synthetic;
    this.starting.set(true);
    this.startingMail.set(!bankOnly);
    const startedAt = new Date().toISOString();
    if (reuseBank) this.jobs.set(bank ? [bank] : []);
    else
      this.jobs.set([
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
        await this.startDemo(owner, startedAt, bankOnly, reuseBank);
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
                  integrationId: account.id,
                  knownRunIds: (status.runs || []).map((r) => r.id),
                  startedAt,
                },
              ]);
              this.save();
              try {
                if (account.initialImportCompleted) {
                  const result = await firstValueFrom(
                    this.mail.importGmail(
                      [account.id],
                      status.minFromDate,
                      status.maxToDate
                    )
                  );
                  if (!this.valid(owner)) return;
                  if (result.started && result.runIds?.length === 1)
                    this.update(key, { runId: result.runIds[0] });
                  else if (!result.started)
                    this.update(key, {
                      state: result.perAccount?.some((a) => !!a.error)
                        ? "partial"
                        : "success",
                    });
                } else {
                  const result = await firstValueFrom(this.mail.startInitialGmailImport(
                    account.id, status.minFromDate, status.maxToDate,
                  ));
                  if (this.valid(owner) && result.runId) this.update(key, { runId: result.runId });
                }
              } catch (error) {
                if (this.valid(owner)) this.update(key, { state: "failed", mailStartFailure: mailStartFailure(error) });
              }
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
      if (this.valid(owner)) {
        this.starting.set(false);
        this.startingMail.set(false);
        this.poll();
      }
    }
  }
  private async startDemo(
    owner: string,
    startedAt: string,
    bankOnly = false,
    skipBank = false
  ) {
    try {
      const data: any = await this.demo.current();
      if (!this.valid(owner)) return;
      const bank = [...data.attempts]
        .reverse()
        .find(
          (a: any) => a.provider === "bank" && a.authorization === "verified"
        );
      if (skipBank) {
      } else if (bank) {
        try {
          await firstValueFrom(
            this.http.post(
              environment.apiUrl +
                "demo-data/onboarding/connections/" +
                encodeURIComponent(bank.id) +
                "/collect",
              {}
            )
          );
          if (this.valid(owner)) this.update("bank", { state: "success" });
        } catch {
          if (this.valid(owner)) this.update("bank", { state: "failed" });
        }
      } else this.update("bank", { state: "failed" });
      for (const mailbox of bankOnly ? [] : data.mailboxes || []) {
        if (!this.valid(owner)) return;
        const key = "mail:" + mailbox.id;
        this.jobs.update((rows) => [
          ...rows,
          {
            key,
            kind: "mail",
            label: mailbox.provider + " · " + mailbox.mailboxKey,
            state: "running",
            startedAt,
          },
        ]);
        this.save();
        const attempt = [...data.attempts]
          .reverse()
          .find(
            (a: any) =>
              a.provider === mailbox.provider &&
              a.mailboxKey === mailbox.mailboxKey &&
              a.authorization === "verified"
          );
        try {
          if (!attempt) throw Error("NO_VERIFIED_MAILBOX");
          await firstValueFrom(
            this.http.post(
              environment.apiUrl +
                "demo-data/onboarding/mailboxes/" +
                encodeURIComponent(attempt.id) +
                "/collect",
              { from: "2026-11-01", to: "2026-11-30", outcome: "completed" }
            )
          );
          if (this.valid(owner)) this.update(key, { state: "success" });
        } catch {
          if (this.valid(owner)) this.update(key, { state: "failed" });
        }
      }
    } catch {
      if (this.valid(owner)) this.update("bank", { state: "failed" });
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
  async check() {
    const owner = this.owner;
    if (!owner || this.checking || !this.valid(owner)) return;
    this.checking = true;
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
        if (!this.valid(owner)) return;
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
          const freshRun = status.runs?.find(run => run.integrationId === job.integrationId &&
            (job.runId ? run.id === job.runId : !job.knownRunIds?.includes(run.id)));
          if (freshRun) {
            const { scan_state: scan, pull_state: pull, processing_state: processing, error_code: error } = freshRun;
            const active = pull === "RUNNING" || pull === "RETRY" || processing === "RUNNING" || processing === "WAITING";
            const failed = scan === "FAILED" || pull === "FAILED" || (pull === "PARTIAL" && scan !== "DONE" && !!error);
            const mailPhase = pull === "RETRY" ? "retrying" : pull === "RUNNING"
              ? (scan === "READY" ? "queued" : "searching") : "processing";
            if (error === "USER_CANCELLED") {
              this.update(job.key, { state: "failed", mailError: error });
            } else if (active) {
              this.update(job.key, { state: "running", mailPhase, runId: freshRun.id });
            } else if (failed) {
              this.update(job.key, { state: "failed", mailError: error || undefined });
            } else if (pull === "PARTIAL" || processing === "ATTENTION") {
              this.update(job.key, { state: "partial" });
            } else if (pull === "COMPLETE" && processing === "COMPLETE") {
              this.update(job.key, { state: "success" });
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
