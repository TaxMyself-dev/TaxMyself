import { Injectable, effect, inject, signal, untracked } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom, timeout, timer } from "rxjs";
import { MyAgentService } from "../../components/my-agent/my-agent.service";
import { IntegrationsService } from "../../services/integrations.service";
import {
  SyncStatusService,
  isPreviousPullResult,
} from "../../services/sync-status.service";
import { OnboardingDemoConnector } from "../onboarding-demo-provider/onboarding-demo-connector.service";
import { environment } from "src/environments/environment";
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
  readonly starting = signal(false);
  private owner: string | null = null;
  private synthetic = false;
  private timer?: ReturnType<typeof setInterval>;
  private queuedMail = false;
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
    this.jobs.set([]); this.starting.set(false); this.queuedMail=false; this.save();
  }
  private bind(owner: string | null) {
    if (owner === this.owner) return;
    if (this.timer) clearInterval(this.timer);
    this.owner = owner;
    this.classifyAfterBank = false;
    this.queuedMail = false;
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
        if (saved.jobs.some((j: SetupCollectionJob) => j.state === "running"))
          this.poll();
      }
    } catch {}
  }
  private valid(owner: string) {
    return this.owner === owner && this.agent.context() === owner;
  }
  private save() {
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
  /** The verified webhook starts the pull. This path only observes and validates it. */
  async startBankForClassification(owner: string, synthetic: boolean, sourceIds: number[], allowReuse = true): Promise<boolean> {
    if (owner !== this.agent.context()) return false;
    this.bind(owner);
    if (synthetic || !allowReuse) {
      this.classifyAfterBank = !synthetic;
      await this.start(owner, synthetic, true);
      return this.valid(owner);
    }
    if (!sourceIds.length) return false;
    const bank: SetupCollectionJob = {
      key: 'bank', kind: 'bank', label: 'תנועות בנק וכרטיסי אשראי',
      state: 'running', startedAt: new Date().toISOString(),
    };
    this.synthetic = false;
    this.jobs.update(jobs => [bank, ...jobs.filter(job => job.kind !== 'bank')]);
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const deadline = Date.now() + 120_000;
    let failure: SetupCollectionJob['state'] = 'pending';
    try {
      while (this.valid(owner) && Date.now() < deadline) {
        const response = await firstValueFrom(this.sync.getSyncResponse().pipe(timeout(5_000)));
        if (!this.valid(owner)) return false;
        const stage = response?.fullSync;
        const now = new Date();
        const today = day.format(now);
        const [year, month] = today.split('-').map(Number);
        const from = new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10);
        const finished = stage?.finishedAt ? new Date(stage.finishedAt) : null;
        if (stage?.processStatus === 'completed' && stage.resultStatus === 'success' && !stage.skipReason && stage.runId &&
            stage.coverage && stage.coverage.from <= from && stage.coverage.to >= today &&
            finished && Number.isFinite(finished.getTime()) && finished <= now && day.format(finished) === today &&
            sourceIds.every(id => response?.sourceResults.some(source =>
              source.sourceRecordId === id && !!source.consentId && source.resultRunId === stage.runId && source.status === 'success'))) {
          this.update('bank', { state: 'success' });
          return true;
        }
        if (stage?.processStatus !== 'running') {
          failure = stage?.resultStatus === 'failed' || stage?.processStatus === 'failed' ? 'failed'
            : stage?.resultStatus === 'partial_success' ? 'partial' : 'pending';
          break;
        }
        await firstValueFrom(timer(1_000));
      }
    } catch { /* A failed status read does not establish coverage. */ }
    if (this.valid(owner)) this.update('bank', { state: failure });
    return false;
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
      if (!bankOnly) this.queuedMail = true;
      return;
    }
    const bank = this.jobs().find((j) => j.kind === "bank");
    const reuseBank = mailOnly || (!bankOnly && bank?.state === "success");
    this.synthetic = synthetic;
    this.starting.set(true);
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
                  if (!result.started)
                    this.update(key, {
                      state: result.perAccount?.some((a) => !!a.error)
                        ? "partial"
                        : "success",
                    });
                } else
                  await firstValueFrom(
                    this.mail.startInitialGmailImport(
                      account.id,
                      status.minFromDate,
                      status.maxToDate
                    )
                  );
              } catch {
                if (this.valid(owner)) this.update(key, { state: "failed" });
              }
            }
          } catch {
            if (this.valid(owner)) {
              this.jobs.update((rows) => [
                ...rows,
                {
                  key: "mail-status",
                  kind: "mail",
                  label: "בדיקת תיבות המייל",
                  state: "failed",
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
    if (this.synthetic || !this.jobs().some((j) => j.state === "running"))
      return;
    this.timer = setInterval(() => {
      if (++this.ticks > 120) {
        clearInterval(this.timer);
        this.jobs.update((rows) =>
          rows.map((j) =>
            j.state === "running" ? { ...j, state: "pending" } : j
          )
        );
        this.save();
        return;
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
        const status = await firstValueFrom(this.mail.getGmailSyncStatus());
        if (!this.valid(owner)) return;
        for (const job of this.jobs().filter(
          (j) => j.integrationId && ["running", "pending"].includes(j.state)
        )) {
          const account = status.accounts.find(
            (a) => a.id === job.integrationId
          );
          if (!account || !account.connected) {
            this.update(job.key, { state: "failed" });
            continue;
          }
          const freshRun = status.runs?.find(
            (r) =>
              r.integrationId === job.integrationId &&
              !job.knownRunIds?.includes(r.id)
          );
          if (freshRun) {
            if (
              freshRun.scan_state === "FAILED" ||
              freshRun.pull_state === "FAILED"
            )
              this.update(job.key, { state: "failed" });
            else if (
              freshRun.processing_state === "ATTENTION" ||
              freshRun.pull_state === "PARTIAL"
            )
              this.update(job.key, { state: "partial" });
            else if (
              freshRun.pull_state === "COMPLETE" &&
              freshRun.processing_state === "COMPLETE"
            )
              this.update(job.key, { state: "success" });
            continue;
          }
          if (account.lastSyncStatus === "RUNNING")
            this.update(job.key, { sawRunning: true });
          else if (
            account.lastSyncStatus === "SUCCESS" &&
            ((account.lastSuccessfulSyncAt || "") >= job.startedAt ||
              job.sawRunning)
          )
            this.update(job.key, { state: "success" });
          else if (account.lastSyncStatus === "ERROR" && job.sawRunning)
            this.update(job.key, { state: "failed" });
        }
      }
    } catch {
      /* A failed status read is not proof that the provider job failed. */
    } finally {
      this.checking = false;
      if (this.queuedMail && !this.jobs().some((j) => j.state === "running")) {
        this.queuedMail = false;
        void this.start(owner, this.synthetic, false, true);
      }

      if (!this.jobs().some((j) => j.state === "running") && this.timer)
        clearInterval(this.timer);
    }
  }
}
