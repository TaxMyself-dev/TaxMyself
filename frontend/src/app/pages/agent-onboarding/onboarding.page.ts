import { CommonModule } from "@angular/common";
import {
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { firstValueFrom } from "rxjs";
import { DialogModule } from "primeng/dialog";
import { SelectModule } from "primeng/select";
import { TextareaModule } from "primeng/textarea";
import { ButtonComponent } from "../../components/button/button.component";
import { ButtonColor, ButtonSize } from "../../components/button/button.enum";
import { environment } from "src/environments/environment";
import { DevAgentPage } from "../dev-agent/dev-agent.page";
import { devAgentApiOverride } from "../dev-agent/dev-agent.route";
interface Field {
  key: string;
  label: string;
  question: string;
  scope: string;
  value: string | null;
  state: string;
}
interface Fact {
  id: string;
  statement: string;
  status: string;
  scope_kind: string;
  effective_date: string | null;
  valid_to_text: string | null;
  date_precision: string;
  recorded_at: string;
  change_kind: string;
}
interface Snapshot {
  summary?: { id: string; approvedAt: string; current: boolean } | null;
  businessNumber: string;
  version: { person: number; business: number };
  invitation: string;
  story: {
    person: string;
    business: string;
    narrative?: string;
    approved?: string;
  };
  fields: Field[];
  facts: Fact[];
  turns: { source_text: string; assistant_text: string }[];
  missing: string[];
  opening: string;
}

@Component({
  selector: "app-agent-onboarding",
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    ButtonComponent,
    DialogModule,
    SelectModule,
    TextareaModule,
    DevAgentPage,
  ],
  templateUrl: "./onboarding.page.html",
  styleUrls: ["./onboarding.page.scss"],
})
export class OnboardingPage implements OnInit, OnDestroy {
  readonly ButtonSize = ButtonSize;
  readonly ButtonColor = ButtonColor;
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly api =
    devAgentApiOverride(this.route.snapshot.queryParamMap.get("api")) ??
    environment.apiUrl;
  readonly chatScreen = viewChild(DevAgentPage);
  readonly visible = signal(true);
  readonly snapshot = signal<Snapshot | null>(null);
  readonly businesses = signal<{ number: string; name: string }[]>([]);
  selected = "";
  readonly summary = signal(false);
  readonly summaryText = signal("");
  readonly editingSummary = signal(false);
  readonly saved = signal(false);
  readonly summarizing = signal(false);
  readonly error = signal("");
  readonly forgetting = signal<string | null>(null);
  summaryDraft = "";
  private readonly loading = signal(false);
  private generation = 0;
  private destroyed = false;
  private finishRequested = false;
  private completing = false;
  readonly busy = computed(() => {
    const screen = this.chatScreen();
    const chat = screen?.chat();
    return (
      this.loading() ||
      !!screen?.loading() ||
      !!(chat && screen?.isBusy(chat)) ||
      !!screen?.voice.active
    );
  });
  readonly messages = computed(() => this.chatScreen()?.chat()?.messages ?? []);
  readonly hasNarrative = computed(
    () =>
      this.messages().some((m) => m.role === "user") ||
      !!this.snapshot()?.turns.length
  );
  readonly businessName = computed(
    () =>
      this.businesses().find(
        (b) => b.number === this.snapshot()?.businessNumber
      )?.name ?? "העסק שלך"
  );
  readonly summaryFields = computed(
    () =>
      this.snapshot()?.fields.filter((f) => f.state === "known" && !!f.value) ??
      []
  );
  canSendControl() {
    const screen = this.chatScreen();
    return !!screen?.chat() && !this.busy() && !screen.draft.trim();
  }
  closeDialog() {
    this.chatScreen()?.voice.cancel();
    this.visible.set(false);
  }
  reopen() {
    this.visible.set(true);
  }
  showSavedSummary() {
    const text = this.snapshot()?.story.approved;
    if (!text) return;
    this.summaryText.set(text);
    this.saved.set(true);
    this.summary.set(true);
    this.visible.set(true);
  }
  async ngOnInit() {
    await this.run(async () => {
      this.businesses.set(
        await firstValueFrom(
          this.http.get<{ number: string; name: string }[]>(
            this.api + "api/agent-profile/businesses"
          )
        )
      );
      const requested = this.route.snapshot.queryParamMap.get("businessNumber");
      this.selected =
        requested && this.businesses().some((b) => b.number === requested)
          ? requested
          : this.businesses()[0]?.number ?? "";
      if (this.selected) {
        await this.load();
        this.showSavedSummary();
      }
    });
  }
  ngOnDestroy() {
    this.destroyed = true;
    this.generation++;
    this.chatScreen()?.voice.cancel();
  }
  private async load() {
    const business = this.selected,
      generation = this.generation;
    const result = await firstValueFrom(
      this.http.get<Snapshot>(this.api + "api/agent-profile", {
        params: { businessNumber: business },
      })
    );
    if (
      !this.destroyed &&
      business === this.selected &&
      generation === this.generation
    )
      this.snapshot.set(result);
  }
  async select() {
    if (this.busy()) return;
    this.chatScreen()?.voice.cancel();
    this.generation++;
    this.snapshot.set(null);
    this.summary.set(false);
    this.summaryText.set("");
    this.saved.set(false);
    this.editingSummary.set(false);
    this.finishRequested = false;
    await this.run(() => this.load());
    this.showSavedSummary();
  }
  async skip() {
    if (!this.canSendControl()) return;
    this.chatScreen()!.send(
      "אני מעדיף לדלג על השאלה האחרונה. אפשר להמשיך לנושא אחר."
    );
  }
  async finish() {
    if (!this.canSendControl() || !this.hasNarrative()) return;
    this.finishRequested = true;
    this.saved.set(false);
    this.editingSummary.set(false);
    this.summarizing.set(true);
    this.error.set("");
    this.chatScreen()!.send(
      "בוא נסיים כאן את ההיכרות לעכשיו. סכם לי בסיפור רציף וטבעי מה אתה יודע עליי ועל העסק, כולל שינויים משמעותיים ומועדיהם אם ידועים. אל תוסיף שאלת המשך."
    );
  }
  async answerFinished(outcome: {
    isError: boolean;
    isAbort: boolean;
    isDisconnect: boolean;
    text: string;
  }) {
    if (this.destroyed || this.completing) return;
    this.completing = true;
    const finish = this.finishRequested;
    this.finishRequested = false;
    const generation = this.generation;
    const failed = outcome.isError || outcome.isAbort || outcome.isDisconnect;
    this.loading.set(true);
    try {
      await this.load();
      if (this.destroyed || generation !== this.generation) return;
      if (failed) {
        this.error.set("התשובה לא הושלמה. אפשר לרענן ולנסות שוב.");
      } else if (finish && outcome.text.trim()) {
        this.summaryText.set(outcome.text);
        this.summary.set(true);
      }
    } catch {
      if (!this.destroyed && generation === this.generation)
        this.error.set("התשובה התקבלה, אך לא הצלחנו לרענן את הפרטים שנשמרו.");
    } finally {
      if (!this.destroyed && generation === this.generation) {
        this.loading.set(false);
        this.summarizing.set(false);
      }
      this.completing = false;
    }
  }
  editSummary() {
    this.summaryDraft = this.summaryText();
    this.editingSummary.set(true);
  }
  finishEditing() {
    if (!this.summaryDraft.trim()) return;
    this.summaryText.set(this.summaryDraft.trim());
    this.editingSummary.set(false);
    this.saved.set(false);
  }
  async saveSummary() {
    const snapshot = this.snapshot();
    if (
      !snapshot ||
      !this.summaryText().trim() ||
      this.editingSummary() ||
      this.busy()
    )
      return;
    await this.run(async () => {
      const result = await firstValueFrom(
        this.http.post<Snapshot>(this.api + "api/agent-profile/summary", {
          businessNumber: this.selected,
          version: snapshot.version,
          summary: this.summaryText().trim(),
        })
      );
      if (!this.destroyed) {
        this.snapshot.set(result);
        this.saved.set(true);
      }
    });
  }
  async forget(factId: string) {
    const snapshot = this.snapshot();
    if (!snapshot || this.busy()) return;
    await this.run(async () => {
      const result = await firstValueFrom(
        this.http.post<Snapshot>(this.api + "api/agent-profile/forget", {
          businessNumber: this.selected,
          factId,
          version: snapshot.version,
        })
      );
      if (!this.destroyed) {
        this.snapshot.set(result);
        this.forgetting.set(null);
        this.summaryText.set("");
        this.summary.set(false);
      }
    });
  }
  async refresh() {
    if (this.busy()) return;
    if (!this.selected) {
      await this.ngOnInit();
      return;
    }
    await this.run(() => this.load());
    this.chatScreen()?.reloadChat();
  }
  displayField(field: Field) {
    if (!field.value) return this.label(field.state);
    return (
      (
        { yes: "כן", no: "לא", true: "כן", false: "לא" } as Record<
          string,
          string
        >
      )[field.value.trim().toLowerCase()] ?? field.value
    );
  }
  label(state: string) {
    return (
      (
        {
          known: "נמסר",
          unknown: "עדיין לא ידוע",
          skipped: "נשאיר להמשך",
          not_applicable: "לא רלוונטי",
          unasked: "עדיין לא סיפרת",
        } as Record<string, string>
      )[state] ?? state
    );
  }
  private async run(action: () => Promise<void>) {
    this.loading.set(true);
    this.error.set("");
    try {
      await action();
    } catch (failure) {
      if (!this.destroyed) {
        const detail = (failure as HttpErrorResponse).error?.message;
        this.error.set(
          typeof detail === "string"
            ? detail
            : "לא הצלחנו לטעון את ההיכרות. אפשר לרענן ולנסות שוב."
        );
      }
    } finally {
      if (!this.destroyed) this.loading.set(false);
    }
  }
}
