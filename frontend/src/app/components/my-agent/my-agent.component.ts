import { DialogModule } from 'primeng/dialog';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TextareaModule } from 'primeng/textarea';
import { environment } from 'src/environments/environment';
import {
  businessTypeOptionsList,
  companyBusinessTypeOptionsList,
  VATReportingType,
} from '../../shared/enums';
import { ButtonComponent } from '../button/button.component';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { InputSelectComponent } from '../input-select/input-select.component';
import { ConversationHistoryComponent } from '../ai-chat/conversation-history.component';
import {
  UnderstandingPreview,
  UnderstandingPreviewComponent,
} from '../../pages/agent-setup/understanding-preview.component';
import { additionalQuestions } from '../../pages/agent-setup/setup-questions';
import { MyAgentService } from './my-agent.service';

interface Profile {
  businessNumber: string;
  businesses: { number: string; name: string; type: string; vatReportingType?: string }[];
  version: { person: number; business: number };
  approvedSummary: string | null;
  businessNotes: string[];
  answers: Record<string, string>;
}
interface Preview {
  pendingNotes?: string[];
  output: UnderstandingPreview;
  continuation: string | null;
}
interface Question {
  key: string;
  text: string;
  options?: { name: string; value: string }[];
}
const yesNo = [
  { name: 'כן', value: 'yes' },
  { name: 'לא', value: 'no' },
];
const questions: Question[] = [
  { key: 'activity', text: 'מה העסק עושה?' },
  {
    key: 'workplace',
    text: 'איפה אתה עובד?',
    options: [
      { name: 'מהבית', value: 'home' },
      { name: 'ממשרד', value: 'office' },
      { name: 'מהבית וגם ממשרד', value: 'both' },
    ],
  },
  { key: 'vehicle', text: 'האם יש לך רכב שמשמש אותך?', options: yesNo },
  {
    key: 'vehicleUse',
    text: 'מה השימוש העיקרי ברכב?',
    options: [
      { name: 'בעיקר לעסק', value: 'business' },
      { name: 'בעיקר פרטי', value: 'private' },
      { name: 'עסקי ופרטי', value: 'mixed' },
    ],
  },
  { key: 'materials', text: 'האם אתה רוכש מוצרים או חומרי גלם לעסק?', options: yesNo },
  { key: 'materialDetails', text: 'אילו מוצרים או חומרי גלם?' },
  { key: 'employees', text: 'אתה מעסיק עובדים?', options: yesNo },
  ...additionalQuestions.map((q) => ({ ...q, options: yesNo })),
  { key: 'businessStory', text: 'מה עוד חשוב שנדע על העסק שלך?' },
].map((q) => ({ ...q, options: q.options?.concat({ name: 'אחר', value: 'other' }) }));

@Component({
  selector: 'app-my-agent',
  standalone: true,
  imports: [
    DialogModule,
    ButtonComponent,
    ReactiveFormsModule,
    TextareaModule,
    InputSelectComponent,
    ConversationHistoryComponent,
    UnderstandingPreviewComponent,
    RouterLink,
  ],
  templateUrl: './my-agent.component.html',
  styleUrls: ['./my-agent.component.scss'],
})
export class MyAgentComponent {
  readonly access = inject(MyAgentService);
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiUrl.replace(/\/?$/, '/') + 'api/agent-setup';
  readonly C = ButtonColor;
  readonly S = ButtonSize;
  readonly profile = signal<Profile | null>(null);
  readonly business = computed(() =>
    this.profile()?.businesses.find((b) => b.number === this.profile()?.businessNumber)
  );
  readonly businesses = computed(
    () => this.profile()?.businesses.map((b) => ({ name: b.name || b.number, value: b.number })) ?? []
  );
  readonly type = computed(
    () =>
      [...businessTypeOptionsList, ...companyBusinessTypeOptionsList].find(
        (t) => t.value === this.business()?.type
      )?.name
  );
  readonly incomplete = computed(() => {
    const a = this.profile()?.answers;
    return !!a && this.visible(a).some((q) => q.key !== 'businessStory' && !a[q.key]);
  });
  readonly period = computed(
    () =>
      ((
        {
          [VATReportingType.MONTHLY_REPORT]: 'חודשי',
          [VATReportingType.DUAL_MONTH_REPORT]: 'דו־חודשי',
        } as Record<string, string>
      )[this.business()?.vatReportingType ?? ''])
  );
  readonly selector = new FormGroup({ business: new FormControl('') });
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly history = signal(false);
  readonly review = signal<Preview | null>(null);
  readonly note = new FormControl('', { nonNullable: true });
  readonly values = new FormGroup<Record<string, FormControl<string>>>({});
  editing: Question | null = null;
  noteIndex: number | null = null;
  expanded = false;
  private generation = 0;
  constructor() {
    for (const q of questions)
      for (const key of q.options ? [q.key, q.key + 'Other'] : [q.key])
        this.values.addControl(key, new FormControl('', { nonNullable: true }));
    effect(
      () => {
        const owner = this.access.context();
        untracked(() => {
          this.generation++;
          this.profile.set(null);
          this.selector.reset();
          this.history.set(false);
          this.cancel();
          this.busy.set(false);
          if (owner) void this.load();
        });
      },
      { allowSignalWrites: true }
    );
  }
  ngOnDestroy() {
    this.generation++;
  }
  async load(businessNumber?: string) {
    const owner = this.access.context(),
      id = ++this.generation;
    if (!owner) return;
    this.cancel();
    this.busy.set(true);
    this.expanded = false;
    try {
      const data = await firstValueFrom(
        this.http.get<Profile>(this.url, { params: businessNumber ? { businessNumber } : {} })
      );
      if (id !== this.generation || owner !== this.access.context()) return;
      if (businessNumber && data.businessNumber !== businessNumber) throw Error();
      this.profile.set(data);
      this.values.reset(data.answers);
      this.selector.controls.business.setValue(data.businessNumber);
    } catch {
      if (id === this.generation) {
        this.selector.controls.business.setValue(this.profile()?.businessNumber ?? '');
        this.error.set('טעינת פרטי העסק נכשלה. אפשר לנסות שוב.');
      }
    } finally {
      if (id === this.generation) this.busy.set(false);
    }
  }
  cancel() {
    this.error.set('');
    this.message.set('');
    this.review.set(null);
    this.noteIndex = null;
    this.editing = null;
    this.note.reset();
    this.values.reset(this.profile()?.answers ?? {});
  }
  edit(q: Question) {
    this.cancel();
    this.editing = q;
  }
  editNote(i: number) {
    this.cancel();
    this.noteIndex = i;
    this.note.setValue(this.profile()?.businessNotes[i] ?? '');
  }
  visible(a: Record<string, string>) {
    return questions.filter(
      (q) =>
        (q.key !== 'vehicleUse' || a.vehicle === 'yes') &&
        (q.key !== 'materialDetails' || a.materials === 'yes')
    );
  }
  fields() {
    const k = this.editing?.key;
    return this.visible(this.values.getRawValue()).filter(
      (q) =>
        q.key === k ||
        (k === 'vehicle' && q.key === 'vehicleUse') ||
        (k === 'materials' && q.key === 'materialDetails')
    );
  }
  display(q: Question, a: Record<string, string>) {
    const v = a[q.key];
    return (
      (v === 'other' ? a[q.key + 'Other'] : q.options?.find((o) => o.value === v)?.name ?? v) || 'לא מולא'
    );
  }
  private async request<T>(suffix: string, body: object, apply: (result: T) => void) {
    const owner = this.access.context(),
      profile = this.profile();
    if (!owner || !profile || this.busy()) return;
    const id = ++this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await firstValueFrom(
        this.http.post<T>(this.url + '/understanding' + suffix, {
          businessNumber: profile.businessNumber,
          ...body,
        })
      );
      if (id === this.generation && owner === this.access.context()) apply(result);
    } catch (e) {
      if (id !== this.generation) return;
      const response = e as { status?: number; error?: { message?: unknown } };
      const message = response.error?.message;
      this.error.set(
        response.status === 409
          ? 'פרטי העסק השתנו. יש לרענן את המידע לפני עריכה.'
          : response.status === 400 && typeof message === 'string' && /[א-ת]/.test(message)
            ? message
            : 'העדכון לא הושלם. בדקו את הפרטים ונסו שוב.'
      );
    } finally {
      if (id === this.generation) this.busy.set(false);
    }
  }
  preview(remove = false, reply?: string) {
    const p = this.profile();
    if (!p) return;
    const notes = [...p.businessNotes],
      i = this.noteIndex;
    if (i !== null && !reply) {
      const text = this.note.value.trim();
      if (!remove && !text) return;
      if (remove) notes.splice(i, 1);
      else if (i < 0) notes.unshift(text);
      else notes[i] = text;
      if (notes.length > 10 || JSON.stringify(notes).length > 2000) {
        this.error.set('אפשר לשמור עד 10 פרטים. יש לקצר את המידע או למחוק פרט קיים.');
        return;
      }
    }
    const answers = this.values.getRawValue();
    if (
      !reply &&
      this.visible(answers).some(
        (q) =>
          q.key !== 'businessStory' &&
          (!answers[q.key]?.trim() || (answers[q.key] === 'other' && !answers[q.key + 'Other']?.trim()))
      )
    ) {
      this.error.set('חסרים פרטים בשאלון. יש להשלים את שאלות החובה ואת הפירוט הנדרש.');
      return;
    }
    const payload = reply
      ? { continuation: this.review()?.continuation, reply }
      : { answers, businessNotes: notes };
    void this.request<Preview>('', { version: p.version, ...payload }, (result) => this.review.set(result));
  }
  accept() {
    const preview = this.review();
    if (!preview?.continuation || preview.output.status !== 'ready') return;
    void this.request<Profile>('/accept', { continuation: preview.continuation }, (profile) => {
      if (profile.businessNumber !== this.profile()?.businessNumber) throw Error();
      this.profile.set(profile);
      this.cancel();
      this.message.set('ההיכרות עם העסק עודכנה.');
    });
  }
}
