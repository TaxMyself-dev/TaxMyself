import {
  Component,
  Input,
  Output,
  EventEmitter,
  OnChanges,
  SimpleChanges,
} from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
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
  imports: [ReactiveFormsModule, TextareaModule, ButtonComponent],
  template: ` <section dir="rtl" aria-label="הבנת פעילות העסק">
    <h2>{{ profile ? "כך הבנתי את העסק שלך" : "תיאור הפעילות שלך" }}</h2>
    @if(busy){
    <p role="status">קוראים את התשובות ומכינים את תיאור העסק…</p>
    } @if(error){
    <p class="error" role="alert">{{ error }}</p>
    } @if(profile; as current){
    <p class="summary"><span class="greeting">היי{{ ownerName.trim() ? " " + ownerName.trim() : "" }} 🙂</span>{{ current.summary }}</p>
    <ul aria-label="פרטים נתמכים">
      @for(fact of supported();track fact.id){
      <li>{{ fact.value }}</li>
      }
    </ul>
    @if(disputed().length){
    <div class="clarify">
      <h3>פרטים שצריך לברר</h3>
      <p>נשמור את שתי הגרסאות לבירור; הן אינן פרטים מוסכמים.</p>
      <ul aria-label="גרסאות במחלוקת">
        @for(fact of disputed();track fact.id){
        <li>{{ fact.value }}</li>
        }
      </ul>
    </div>
    } @if((current.status==='clarification_needed' && current.question) ||
    (reviewMode && correcting)){
    <div class="question">
      <label for="understanding-reply">{{
        current.question?.text || "מה פספסנו או מה צריך לתקן?"
      }}</label
      ><textarea
        pTextarea
        id="understanding-reply"
        [formControl]="reply"
        rows="3"
        maxlength="1500"
        [readonly]="busy"
        placeholder="אפשר לענות בקצרה"
      ></textarea>
      <div class="actions">
        <app-p-button
          buttonText="עדכון התיאור"
          [buttonColor]="C.YELLOW"
          [buttonSize]="S.AUTO"
          [disabled]="busy || !reply.value.trim() || reply.value.length > 1500"
          (onButtonClicked)="submit()"
        /><app-p-button
          [buttonText]="reviewMode && correcting ? 'ביטול' : 'אשלים בהמשך'"
          [buttonColor]="C.TRANSPARET"
          [buttonSize]="S.AUTO"
          variant="text"
          [disabled]="busy"
          (onButtonClicked)="cancelCorrection()"
        />
      </div>
    </div>
    } @if(current.status==='unresolved'){
    <p class="muted" role="status">
      יש פרטים שעדיין צריך לברר. אפשר להשלים אותם בהמשך.
    </p>
    } @if(reviewMode && current.status==='ready' && !correcting){
    <div class="actions">
      <app-p-button
        buttonText="מעולה, הבנתם אותי בדיוק — אפשר להמשיך"
        [buttonColor]="C.YELLOW"
        [buttonSize]="S.AUTO"
        [disabled]="busy"
        (onButtonClicked)="confirm.emit()"
      /><app-p-button
        buttonText="פספסתם משהו קטן — אני רוצה לתקן"
        [buttonColor]="C.WHITE_BORDER"
        [buttonSize]="S.AUTO"
        [disabled]="busy"
        (onButtonClicked)="correcting = true"
      />
    </div>
    } @if(reviewMode && current.status==='unresolved' &&
    !correcting){<app-p-button
      buttonText="אוסיף פרטים כדי לדייק"
      [buttonColor]="C.WHITE_BORDER"
      [buttonSize]="S.AUTO"
      (onButtonClicked)="correcting = true"
    />}
    <p class="muted">תיאור לבדיקה. מסקנות הסוכן אינן נשמרות כאן אוטומטית.</p>
    }@else if(!busy){
    <p class="muted">
      אחרי השלמת השאלות אפשר לבדוק את התיאור ולברר רק פרטים שחסרים להבנת
      הפעילות.
    </p>
    }
  </section>`,
  styles: [
    `
      :host {
        display: block;
        color: inherit;
      }
      section {
        border-block-start: 1px solid #e0eae5;
        padding-block: 24px;
        text-align: start;
      }
      h2 {
        font-size: 20px;
        margin: 0 0 12px;
      }
      h3 {
        font-size: 16px;
        margin: 0 0 8px;
      }
      .summary {
        line-height: 1.8;
        max-width: 70ch;
      }
      .greeting {
        display: block;
      }
      ul {
        padding-inline-start: 22px;
        line-height: 1.8;
      }
      .clarify {
        border-inline-start: 3px solid #b78843;
        padding: 12px 18px;
        margin-block: 18px;
        background: #fffaf2;
      }
      .question {
        margin-block: 22px;
      }
      label {
        display: block;
        font-weight: 600;
        line-height: 1.6;
        margin-block-end: 10px;
      }
      textarea {
        width: 100%;
        box-sizing: border-box;
        font: inherit;
        line-height: 1.6;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        margin-block-start: 12px;
      }
      .muted {
        color: #738581;
        font-size: 13px;
        line-height: 1.6;
      }
      .error {
        color: #943c3c;
      }
    `,
  ],
})
export class UnderstandingPreviewComponent implements OnChanges {
  @Input() profile: UnderstandingPreview | null = null;
  @Input() ownerName = "";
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
