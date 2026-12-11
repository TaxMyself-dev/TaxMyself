import { CommonModule } from "@angular/common";
import {
  Component,
  effect,
  inject,
  OnDestroy,
  signal,
  untracked,
} from "@angular/core";
import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { ActivatedRoute, Router } from "@angular/router";
import { toSignal } from "@angular/core/rxjs-interop";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";
import { firstValueFrom } from "rxjs";
import { environment } from "src/environments/environment";
import { MyAgentService } from "../../components/my-agent/my-agent.service";
import { ButtonComponent } from "../../components/button/button.component";
import { ButtonColor, ButtonSize } from "../../components/button/button.enum";
import { InputTextComponent } from "../../components/input-text/input-text.component";
export interface TrialDecision {
  classification?: {
    status: "selected" | "clarify" | "unavailable";
    subCategoryId: number | null;
    categoryId?: number;
    categoryName?: string;
    subCategoryName?: string;
    mappingStatus?: "ready" | "private" | "missing_mapping";
    reportScope?: string | null;
    reason: string;
    question: string | null;
    missingInformation: string[];
  };
  connection?: {
    supplierKind: string;
    supplierKnowledge: "recognized" | "inferred" | "unknown";
    resourceLinks: {
      resource: string;
      mapResourceIndex: number | null;
      activityIds: string[];
      activityFit: "ordinary" | "conditional";
      explanation: string;
    }[];
    accountInfluence: string;
    decisiveInformation: string;
  };
  purpose: "business" | "private" | "mixed" | "clarify";
  reason: string;
  question: string | null;
  missingInformation: string[];
  evidence: { sourceId: string; quote: string }[];
}
export interface TrialRow {
  id: number;
  merchant: string;
  amount: number;
  currency: string;
  date: string;
  accountName: string | null;
  accountPurpose: string;
  currentCategory: string | null;
  currentSubCategory: string | null;
  snapshotId: string;
}
export interface TrialSnapshot {
  businessNumber: string;
  businessName: string;
  profileVersion: number;
  profileSnapshotId: string;
  profile: { id: string; text: string }[];
  missingProfile: string[];
  rows: TrialRow[];
  readOnly: true;
}
interface TrialMapNode {
  id: string;
  label: string;
  basis: "stated" | "inferred";
  explanation: string;
  evidence: { sourceId: string; quote: string }[];
}
interface TrialMapResult {
  profileSnapshotId: string;
  readOnly: true;
  modelCalled: boolean;
  map: {
    summary: string;
    offerings: TrialMapNode[];
    activities: (TrialMapNode & { offeringIds: string[] })[];
    operatingContext: {
      id: string;
      label: string;
      kind: string;
      explanation: string;
      evidence: { sourceId: string; quote: string }[];
    }[];
    resources: {
      label: string;
      explanation: string;
      activityIds: string[];
      contextIds: string[];
      conditions: string[];
    }[];
    unknowns: {
      question: string;
      importance: "essential" | "refinement";
      limits: string;
      sourceIds: string[];
    }[];
  };
}
interface TrialResult {
  activityMap?: TrialMapResult["map"];
  profileSnapshotId?: string;
  decision: TrialDecision;
  snapshotId: string;
  readOnly: true;
  modelCalled: boolean;
}
@Component({
  selector: "app-classification-preview",
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    ButtonComponent,
    InputTextComponent,
  ],
  templateUrl: "./classification-preview.page.html",
  styleUrls: ["./classification-preview.page.scss"],
})
export class ClassificationPreviewPage implements OnDestroy {
  private readonly http = inject(HttpClient);
  readonly agent = inject(MyAgentService);
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);
  private readonly base =
    environment.apiUrl.replace(/\/?$/, "/") + "api/classification-preview";
  private generation = 0;
  private identity: string | null | undefined = undefined;
  private requestedBusiness: string | undefined;
  readonly data = signal<TrialSnapshot | null>(null);
  readonly loading = signal(false);
  readonly activityMap = signal<TrialMapResult | null>(null);
  readonly mapBusy = signal(false);
  readonly mapError = signal("");
  readonly error = signal("");
  readonly results = signal<Record<number, TrialResult>>({});
  readonly errors = signal<Record<number, string>>({});
  readonly running = signal<number | null>(null);
  readonly batchRunning = signal(false);
  readonly batchRows = signal<number[]>([]);
  readonly stopRequested = signal(false);
  readonly answers = new FormGroup<Record<string, FormControl<string>>>({});
  readonly C = ButtonColor;
  readonly S = ButtonSize;
  constructor() {
    effect(() => {
      const owner = this.agent.context(),
        business = this.params()?.get("businessNumber") || undefined;
      untracked(() => {
        if (this.identity === owner && this.requestedBusiness === business)
          return;
        this.identity = owner;
        this.requestedBusiness = business;
        this.reset();
        if (owner) void this.load(owner, business);
        else this.error.set("הניסוי זמין לבעל החשבון עם הרשאת AI בלבד.");
      });
    });
  }
  private reset() {
    ++this.generation;
    this.stopRequested.set(true);
    this.data.set(null);
    this.activityMap.set(null);
    this.mapBusy.set(false);
    this.mapError.set("");
    this.results.set({});
    this.errors.set({});
    this.running.set(null);
    this.batchRunning.set(false);
    this.batchRows.set([]);
    this.loading.set(false);
    this.error.set("");
    for (const key of Object.keys(this.answers.controls))
      this.answers.removeControl(key);
  }
  private current(owner: string, generation: number) {
    return generation === this.generation && this.agent.context() === owner;
  }
  async refresh() {
    const owner = this.agent.context(),
      business =
        this.data()?.businessNumber ||
        this.params()?.get("businessNumber") ||
        undefined;
    this.reset();
    if (owner) await this.load(owner, business);
  }
  private async load(owner: string, business?: string) {
    const generation = this.generation;
    this.loading.set(true);
    try {
      const data = await firstValueFrom(
        this.http.get<TrialSnapshot>(this.base, {
          params: business ? { businessNumber: business } : {},
        })
      );
      if (!this.current(owner, generation)) return;
      this.data.set(data);
      for (const row of data.rows)
        this.answers.addControl(
          "answer-" + row.id,
          new FormControl("", {
            nonNullable: true,
            validators: [Validators.maxLength(1500)],
          })
        );
    } catch (e) {
      if (this.current(owner, generation)) this.error.set(this.message(e));
    } finally {
      if (this.current(owner, generation)) this.loading.set(false);
    }
  }
  private message(error: unknown) {
    const e = error as HttpErrorResponse;
    return typeof e.error?.message === "string"
      ? e.error.message
      : e.status === 403
      ? "אין הרשאה לניסוי הזה."
      : e.status === 404
      ? "יש לבחור עסק שבבעלותך. הניסוי זמין בסביבת DEV עם הרשאת AI."
      : "הבדיקה לא הושלמה. לא נשמר סיווג. אפשר לרענן ולנסות שוב במפורש.";
  }
  async buildMap() {
    const owner = this.agent.context(),
      data = this.data(),
      generation = this.generation;
    if (
      !owner ||
      !data?.profileSnapshotId ||
      this.mapBusy() ||
      this.running() !== null ||
      this.batchRunning()
    )
      return;
    this.mapBusy.set(true);
    this.activityMap.set(null);
    this.mapError.set("");
    try {
      const result = await firstValueFrom(
        this.http.post<TrialMapResult>(this.base + "/activity-map", {
          businessNumber: data.businessNumber,
          profileSnapshotId: data.profileSnapshotId,
        })
      );
      if (!this.current(owner, generation)) return;
      if (
        !result.readOnly ||
        result.profileSnapshotId !== data.profileSnapshotId
      ) {
        this.mapError.set("פרופיל העסק השתנה. יש לרענן את המסך.");
        return;
      }
      this.results.set({});
      this.activityMap.set(result);
    } catch (error) {
      if (this.current(owner, generation))
        this.mapError.set(this.message(error));
    } finally {
      if (this.current(owner, generation)) this.mapBusy.set(false);
    }
  }
  mapOfferingLabel(id: string) {
    return (
      this.activityMap()?.map.offerings.find((s) => s.id === id)?.label || id
    );
  }
  mapContextLabel(id: string) {
    return (
      this.activityMap()?.map.operatingContext.find((c) => c.id === id)
        ?.label || id
    );
  }
  connectionActivityLabel(result: TrialResult, id: string) {
    return result.activityMap?.activities.find((a) => a.id === id)?.label || id;
  }
  mapActivityLabel(id: string) {
    return (
      this.activityMap()?.map.activities.find((a) => a.id === id)?.label || id
    );
  }
  async run(row: TrialRow) {
    const owner = this.agent.context(),
      data = this.data(),
      generation = this.generation;
    if (
      !owner ||
      !data ||
      this.running() !== null ||
      this.mapBusy() ||
      this.batchRunning() ||
      row.amount >= 0 ||
      data.rows.find((r) => r.id === row.id)?.snapshotId !== row.snapshotId
    )
      return false;
    const answer =
      this.answers.controls["answer-" + row.id]?.value.trim() || "";
    if (answer.length > 1500) {
      this.errors.update((e) => ({
        ...e,
        [row.id]: "התשובה מוגבלת ל־1500 תווים.",
      }));
      return false;
    }
    this.answers.controls["answer-" + row.id]?.disable({ emitEvent: false });
    this.running.set(row.id);
    this.errors.update((e) => ({ ...e, [row.id]: "" }));
    try {
      const result = await firstValueFrom(
        this.http.post<TrialResult>(this.base, {
          businessNumber: data.businessNumber,
          transactionId: row.id,
          snapshotId: row.snapshotId,
          ...(answer ? { answer } : {}),
        })
      );
      if (!this.current(owner, generation)) return false;
      this.accept(row, result, data);
      return true;
    } catch (e) {
      if (
        this.current(owner, generation) &&
        (e as HttpErrorResponse).status === 409
      ) {
        this.results.update((current) => {
          const next = { ...current };
          delete next[row.id];
          return next;
        });
      }
      if (this.current(owner, generation))
        this.errors.update((errors) => ({
          ...errors,
          [row.id]: this.message(e),
        }));
      return false;
    } finally {
      if (this.current(owner, generation)) {
        this.answers.controls["answer-" + row.id]?.enable({ emitEvent: false });
        this.running.set(null);
      }
    }
  }
  private accept(row: TrialRow, result: TrialResult, data: TrialSnapshot) {
    if (
      result.snapshotId !== row.snapshotId ||
      result.readOnly !== true ||
      (result.activityMap &&
        result.profileSnapshotId !== data.profileSnapshotId)
    )
      throw Error("STALE_RESULT");
    if (
      result.activityMap &&
      result.profileSnapshotId === data.profileSnapshotId
    )
      this.activityMap.set({
        map: result.activityMap,
        profileSnapshotId: result.profileSnapshotId,
        readOnly: true,
        modelCalled: true,
      });
    this.results.update((r) => ({ ...r, [row.id]: result }));
  }
  async runAll() {
    const owner = this.agent.context(),
      data = this.data(),
      generation = this.generation;
    if (
      !owner ||
      !data ||
      this.mapBusy() ||
      this.batchRunning() ||
      this.running() !== null
    )
      return;
    this.batchRunning.set(true);
    this.stopRequested.set(false);
    const pending = data.rows.filter(
      (r) => r.amount < 0 && !this.results()[r.id]
    );
    try {
      for (let offset = 0; offset < pending.length; offset += 54) {
        if (!this.current(owner, generation) || this.stopRequested()) break;
        const rows = pending.slice(offset, offset + 54);
        const requests = rows.map((row) => {
          const answer =
            this.answers.controls["answer-" + row.id]?.value.trim() || "";
          if (answer.length > 1500) throw Error("ANSWER_TOO_LONG");
          return {
            transactionId: row.id,
            snapshotId: row.snapshotId,
            ...(answer ? { answer } : {}),
          };
        });
        this.batchRows.set(rows.map((r) => r.id));
        const response = await firstValueFrom(
          this.http.post<{
            readOnly: true;
            results: {
              transactionId: number;
              status: number;
              message?: string;
              result?: TrialResult;
            }[];
          }>(this.base + "/bulk", {
            businessNumber: data.businessNumber,
            requests,
          })
        );
        if (!this.current(owner, generation)) return;
        if (
          !response.readOnly ||
          !Array.isArray(response.results) ||
          response.results.length !== rows.length ||
          new Set(response.results.map((r) => r.transactionId)).size !==
            rows.length ||
          response.results.some(
            (r) => !rows.some((row) => row.id === r.transactionId)
          )
        )
          throw Error("INVALID_BATCH_RESULT");
        let failed = false;
        for (const item of response.results) {
          const row = rows.find((r) => r.id === item.transactionId)!;
          if (item.status === 200 && item.result) {
            try {
              this.accept(row, item.result, data);
              this.errors.update((e) => ({ ...e, [row.id]: "" }));
            } catch {
              failed = true;
              this.errors.update((e) => ({
                ...e,
                [row.id]: "תוצאת הבדיקה אינה עדכנית. יש לרענן.",
              }));
            }
          } else {
            failed = true;
            this.errors.update((e) => ({
              ...e,
              [row.id]: item.message || "הבדיקה לא הושלמה. לא נשמר סיווג.",
            }));
          }
        }
        this.batchRows.set([]);
        if (failed) break;
      }
    } catch (error) {
      if (this.current(owner, generation)) this.error.set(this.message(error));
    } finally {
      if (this.current(owner, generation)) {
        this.batchRows.set([]);
        this.batchRunning.set(false);
      }
    }
  }
  question(decision: TrialDecision) {
    return decision.question || decision.classification?.question || null;
  }
  missing(decision: TrialDecision) {
    return [
      ...new Set([
        ...decision.missingInformation,
        ...(decision.classification?.missingInformation || []),
      ]),
    ];
  }
  purpose(value: string) {
    return (
      (
        {
          business: "עסקית — הצעה",
          private: "פרטית — הצעה",
          mixed: "מעורבת — הצעה",
          clarify: "נדרשת הבהרה",
        } as Record<string, string>
      )[value] || value
    );
  }
  accountPurpose(value: string) {
    return (
      (
        {
          business: "עסקי",
          home: "פרטי",
          mixed: "משולב",
          unknown: "ללא אופי פעילות",
        } as Record<string, string>
      )[value] || value
    );
  }
  sourceLabel(id: string) {
    return (
      (
        {
          "profile:activity": "תחום הפעילות",
          "profile:workplace": "מקום העבודה",
          "profile:vehicle": "רכב",
          "profile:materials": "מוצרים וחומרים",
          "profile:employees": "עובדים",
          "profile:registration": "סוג העסק",
          transaction: "פרטי התנועה",
          answer: "התשובה שלך לתנועה",
          account: "החשבון המשויך",
        } as Record<string, string>
      )[id] || (id.startsWith("profile:fact:") ? "סיפור העסק" : "מידע מהפרופיל")
    );
  }
  expenseCount() {
    return this.data()?.rows.filter((r) => r.amount < 0).length || 0;
  }
  resultCount() {
    return Object.keys(this.results()).length;
  }
  editProfile() {
    if (!this.agent.onboardingContext()) return;
    void this.router.navigate(["/agent/setup"], {
      queryParams: { businessNumber: this.data()?.businessNumber },
    });
  }
  ngOnDestroy() {
    this.reset();
  }
}
