import {
  Component,
  Input,
  Output,
  EventEmitter,
  OnChanges,
  SimpleChanges,
} from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { ProgressSpinnerModule } from "primeng/progressspinner";
import { TextareaModule } from "primeng/textarea";
import { ButtonComponent } from "../../components/button/button.component";
import { ButtonColor, ButtonSize } from "../../components/button/button.enum";
export interface UnderstandingPreview {
  status: "ready" | "clarification_needed" | "unresolved";
  summary: string;
  facts: {
    id: string;
    dimension: string;
    value: string;
    evidence?: { sourceId: string }[];
    state: "supported" | "disputed";
  }[];
  issues: {
    id: string;
    kind: "ambiguity" | "contradiction";
    factIds: string[];
  }[];
  question: null | { text: string; issueIds: string[] };
}
/** Pure preview: no HTTP, storage, profile writes or automation actions. */
@Component({
  selector: "app-understanding-preview",
  standalone: true,
  imports: [ReactiveFormsModule, TextareaModule, ButtonComponent, ProgressSpinnerModule],
  templateUrl: "./understanding-preview.component.html",
  styleUrl: "./understanding-preview.component.scss",
})
export class UnderstandingPreviewComponent implements OnChanges {
  @Input() profile: UnderstandingPreview | null = null;
  @Input() pendingNotes: readonly string[] = [];
  @Input() ownerName = "";
  @Input() webinar = false;
  @Input() busy = false;
  @Input() reviewMode = false;
  @Output() confirm = new EventEmitter<void>();
  correcting = false;
  @Input() error = "";
  @Output() answer = new EventEmitter<string>();
  @Output() defer = new EventEmitter<void>();
  readonly reply = new FormControl("", { nonNullable: true });
  readonly C = ButtonColor;
  readonly S = ButtonSize;
  ngOnChanges(changes: SimpleChanges) {
    if (changes["profile"]) {
      this.reply.reset("");
      this.correcting = false;
    }
  }
  summaryText(profile: UnderstandingPreview) {
    if (profile.status !== 'ready') return profile.summary;
    return profile.summary.replace(/\s*הכו?ל מדויק[^?]*[?]\s*$/, '').trimEnd();
  }
  disputed() {
    const ids = new Set(
      this.profile?.issues
        .filter((i) => i.kind === "contradiction")
        .flatMap((i) => i.factIds) || []
    );
    return (this.profile?.facts || []).filter(
      (f) => f.state === "disputed" || ids.has(f.id)
    );
  }
  supported() {
    const disputed = this.disputed(),
      ids = new Set(disputed.map((f) => f.id));
    return (this.profile?.facts || []).filter(
      (f) => f.state === "supported" && !ids.has(f.id)
    );
  }
  cards() {
    const profile = this.profile;
    if (!profile) return [];
    const pending = new Set(profile.issues
      .filter(issue => profile.question?.issueIds.includes(issue.id))
      .flatMap(issue => issue.factIds));
    const groups = [
      { label: "תחום הפעילות", dimensions: ["activity", "business_activity", "services"] },
      { label: "מקום העבודה", dimensions: ["workplace", "work_location"] },
      { label: "שימוש ברכב", dimensions: ["vehicle", "vehicle_use", "vehicleuse", "transport"] },
    ];
    if (this.webinar) groups.push(
      { label: "ספקים ופרילנסרים", dimensions: ["subcontractors"] },
      { label: "ציוד וחומרי גלם", dimensions: ["materials"] },
      { label: "עובדים", dimensions: ["employees"] },
    );
    const known = this.supported();
    const cards = groups.flatMap(group => {
      const matches = (fact: UnderstandingPreview["facts"][number]) =>
        [fact.dimension, ...(fact.evidence ?? []).map(item => item.sourceId)].some(
          key => group.dimensions.includes(key.trim().toLowerCase().replace(/[ -]/g, "_")),
        );
      const needsClarification = profile.facts.some(fact => pending.has(fact.id) && matches(fact));
      const fact = known.find(matches);
      return needsClarification || fact ? [{
        label: group.label, value: needsClarification ? "דרושה הבהרה" : this.webinar
          ? fact!.value.replace(/^יש רכב; שימוש עיקרי: |^מוצרים וחומרי גלם: /, '') : fact!.value,
        needsClarification,
      }] : [];
    });
    if (profile.question && !cards.some(card => card.needsClarification)) {
      cards.push({ label: "פרט נוסף", value: "דרושה הבהרה", needsClarification: true });
    }
    return cards;
  }
  expenseExamples() {
    if (!this.webinar || this.profile?.status !== 'ready') return [];
    const values = new Map(this.supported().map(fact => [fact.id, fact.value]));
    const examples: string[] = [];
    if (values.get('vehicle')?.startsWith('יש רכב')) examples.push('דלק, חניה וטיפולים לרכב');
    if (values.get('subcontractors') === 'עבודה עם פרילנסרים או ספקי משנה') examples.push('תשלומים לספקי משנה');
    if (values.get('paidPremises') === 'מקום עבודה בתשלום') examples.push('שכירות והחזקת משרד');
    if (values.get('materials')?.startsWith('מוצרים וחומרי גלם: ')) examples.push('רכישות ציוד וחומרים');
    return examples;
  }
  cancelCorrection() {
    if (this.busy) return;
    if (this.reviewMode && this.correcting) { this.correcting=false; this.reply.reset(''); }
    else this.defer.emit();
  }
  submit() {
    const text = this.reply.value.trim();
    if (
      this.busy ||
      !text ||
      text.length > 1500 ||
      (!this.reviewMode &&
        (this.profile?.status !== "clarification_needed" ||
          !this.profile.question))
    )
      return;
    this.answer.emit(text);
  }
}
