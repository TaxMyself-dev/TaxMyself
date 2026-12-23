import { ConversationStore, ConversationScope, conversationKey, conversationLabel } from '../../components/ai-chat/conversation-store.service';
import { ConversationNameComponent } from '../../components/ai-chat/conversation-name.component';
import { SimpleChanges } from '@angular/core';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { ButtonComponent } from '../../components/button/button.component';
import { AgentVoice } from './agent-voice';
import { actionCard } from './action-card';
import { InputTextComponent } from '../../components/input-text/input-text.component';
import { Subscription } from 'rxjs';

import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { devAgentDocumentDraft, devAgentApprovalView } from './dev-agent-chat-parts';
import { CommonModule } from '@angular/common';
import { classificationCard, classificationApprovalDecision, ClassificationCard } from './classification-card';
import { Component, ElementRef, OnDestroy, OnInit, ViewChild, Input, Output, EventEmitter, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import type { Chat } from '@ai-sdk/angular';
import type { UIMessage } from 'ai';
import { firstValueFrom } from 'rxjs';
import { take } from 'rxjs/operators';
import { ClientPanelService } from 'src/app/services/clients-panel.service';
import { environment } from 'src/environments/environment';
import {
  callDevAgentFunction,
  createDevAgentChat,
  DevAgentChatContext,
  devAgentFollowUps,
  devAgentHeaders,
  devAgentQuestionView,
  DevAgentQuestionOption,
  DevAgentQuestionView,
  DevAgentRequestAuth,
  devAgentSavedMemory,
  DevAgentSavedMemory,
  fetchDevAgentFollowUps,
  fixedContextAuth,
  readDevAgentConversation,
  withDevAgentFollowUps,
} from './dev-agent-chat';
import { devAgentApiOverride } from './dev-agent.route';

type MessagePart = UIMessage['parts'][number];

// A tool part as the stream builds it (type `tool-<name>`), read loosely: the
// page shows every tool, whatever its input and output.
interface ToolPartView {
  name: string;
  state: string;
  input: unknown;
  output: unknown;
  errorText: string | null;
  approvalId: string | null;
}

// A stored conversation the user can reopen (listAgentChatConversations).
interface DevAgentConversationRow {
  id: string;
  name: string | null;
  firstText?: string | null;
  createdAt: string;
}

const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u;

// Only a local backend may stand in for the app's (devAgentApiOverride).
const devAgentApiUrl = (override: string | null) => devAgentApiOverride(override) ?? environment.apiUrl;

const examplePrompts = [
  'כמה הוצאתי על דלק השנה?',
  'כמה אני מוציא על פלאפון?',
  'על מה הוצאתי הכי הרבה השנה?',
  'תראה לי את ההוצאות של החודש האחרון לפי ספק',
];

/**
 * The shared AI chat screen (backend/agent) against the real
 * backend: a chat that streams the agent's answers and shows everything it
 * does — each tool call with its input and output, approval cards to approve
 * or deny, askUserQuestion's buttons (answered by the page, Phase 3.1),
 * follow-ups as they are written and after a reload, a "saved" notice with
 * undo for a remembered fact, reasoning summaries and the stream's data
 * parts. The conversation is in the URL (?chat=), so a reload reopens it
 * and follows an answer still running. The AI module opens /agent/chat;
 * the additional /dev/agent diagnostic route exists only when enabled by
 * environment.agentDevPage (app-routing.module.ts).
 */
@Component({
  selector: 'app-dev-agent',
  standalone: true,
  imports: [CommonModule, FormsModule, ButtonComponent, InputTextComponent, ConversationNameComponent],
  templateUrl: './dev-agent.page.html',
  styleUrls: ['./dev-agent.page.scss'],
})
export class DevAgentPage implements OnInit, OnDestroy {
  readonly buttonColor = ButtonColor;
  readonly buttonSize = ButtonSize;
  @Input() requestedConversation:{id:string;version:number}|null=null;
  @Output() exitPanel=new EventEmitter<void>();
  private readonly conversationStore=inject(ConversationStore);
  private conversationSubscription?:Subscription;
  readonly conversationName=signal<string|null>(null);
  readonly ending=signal(false);
  private titleEligible=false;
  private titlePending=false;
  private metadataGeneration=0;
  readonly labelConversation=conversationLabel;
  get conversationTitle():string {return conversationLabel({name:this.conversationName(),firstText:this.chat()?.messages.find(m=>m.role==='user')?.parts.flatMap(p=>p.type==='text'?[p.text]:[]).join(' ')});}
  private scope():ConversationScope|null {const context=this.context();return context?{apiUrl:this.apiUrl,context,auth:fixedContextAuth(this.auth,context)}:null;}
  get conversationLocked():boolean {const scope=this.scope(),chat=this.chat();return this.ending() || !!(scope&&chat&&this.conversationStore.deleting().has(conversationKey(scope,chat.id)));}
  readonly renameConversation=async(id:string,name:string)=>{const scope=this.scope();if(!scope||this.contextChanged||this.chat()?.id!==id||this.conversationLocked)throw Error('STALE_CHAT');await this.conversationStore.rename(scope,id,name);};
  ngOnChanges(changes:SimpleChanges){if(changes['requestedConversation']&&!changes['requestedConversation'].firstChange&&this.requestedConversation&&this.context())void this.switchConversation(this.requestedConversation.id);}
  async switchConversation(id:string){if(this.chat()?.id===id)return;if(this.chat() && this.isBusy(this.chat()!) && !(await this.stop()))return;this.draft='';await this.openChat(id);}
  async endConversation():Promise<boolean>{this.voice.cancel();this.ending.set(true);try{const chat=this.chat();return !chat || (!chat.messages.length&&!this.isBusy(chat)) || await this.stop();}finally{this.ending.set(false);}}
  @Input() assistantPanel = false;
  @Input() assistantExpanded = false;
  @Input() onboardingBusiness: string | null = null;
  @Input() onboardingOpening = '';
  @Output() turnCompleted = new EventEmitter<{isError: boolean; isAbort: boolean; isDisconnect: boolean; text: string}>();

  private readonly afAuth = inject(AngularFireAuth);
  private readonly clientPanelService = inject(ClientPanelService);

  private readonly router = inject(Router);
  private readonly automation = inject(MyAgentService);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;

  @ViewChild('scroller') private scroller?: ElementRef<HTMLElement>;

  readonly examplePrompts = examplePrompts;
  // The backend the agent runs in: the app's, or another local one given as
  // ?api=http://localhost:3011/ (several worktrees' backends run side by side).
  // Read from the route, so it holds after an in-app navigation too.
  readonly apiUrl = devAgentApiUrl(this.query.get('api'));
  readonly diagnosticView = this.router.url?.startsWith('/dev/agent') === true;

  loading = signal<'session' | 'history' | null>('session');
  private loadGeneration = 0;

  // Dev-only, credential-free timings distinguish server waits from rendering.
  private recordStartup(stage: string, started: number) {
    console.info('[dev-agent startup]', stage, Math.round(performance.now() - started), 'ms');
  }

  chat = signal<Chat<UIMessage> | null>(null);
  // The context the chat belongs to (agent user, client), read once per
  // session: a chat never moves to another client. The business is the
  // agent's to resolve from the conversation (never the app's active one).
  context = signal<DevAgentChatContext | null>(null);
  setupError = signal<string | null>(null);
  locale = signal<'he' | 'en'>('he');
  // The user's stored conversations, to reopen one.
  conversations = signal<DevAgentConversationRow[]>([]);
  // Memories whose "saved" notice was undone on this page.
  undoneMemories = signal<ReadonlySet<string>>(new Set());
  // Question calls pressed on this page, until the answer goes on.
  private pendingAnswers = new Set<string>();
  // The answer streaming now asked for follow-ups (data-followUpsPending).
  private followUpsPending = false;
  draft = '';
  readonly actionCard = actionCard;
  readonly interactionPending = signal<ReadonlySet<string>>(new Set());
  readonly questionDrafts = signal<Record<string,string>>({});
  readonly editingApproval = signal<string|null>(null);
  readonly editNotes = signal<Record<string,string>>({});
  setQuestionDraft(id:string,text:string) {this.questionDrafts.update(values=>({...values,[id]:text}));}
  setEditNote(id:string,text:string) {this.editNotes.update(values=>({...values,[id]:text}));}
  hasOpenQuestion(chat:Chat<UIMessage>) {return chat.messages.at(-1)?.parts.some(part=>this.question(part)?.status==='open') ?? false;}
  questionActive(view:DevAgentQuestionView,chat:Chat<UIMessage>) {return view.status==='open' && chat.messages.at(-1)?.role==='assistant' && chat.messages.at(-1)?.parts.some(part=>this.question(part)?.toolCallId===view.toolCallId && this.question(part)?.status==='open') === true;}
  async answerQuestionText(view:DevAgentQuestionView) {const text=(this.questionDrafts()[view.toolCallId]??'').trim();if(text && text.length<=2000)await this.submitQuestion(view,{text});}
  async submitQuestion(view:DevAgentQuestionView,output:{text:string}|{value:string;label:string}) {
    const chat=this.chat();if(!chat||this.conversationLocked||this.isBusy(chat)||this.contextChanged||this.interactionPending().size||!this.questionActive(view,chat))return;
    this.voice?.cancel();this.interactionPending.set(new Set([view.toolCallId]));this.pendingAnswers.add(view.toolCallId);
    try {await chat.addToolOutput({tool:'askUserQuestion',toolCallId:view.toolCallId,output} as never);}
    catch {this.pendingAnswers.delete(view.toolCallId);this.setupError.set('לא הצלחנו לשלוח את התשובה. הטקסט נשמר; אפשר לנסות שוב.');}
    finally {if(this.chat()===chat)this.interactionPending.set(new Set());}this.scrollDown();
  }
  async reviseApproval(id:string,messageId:string,part:MessagePart) {
    const chat=this.chat(),note=(this.editNotes()[id]??'').trim();
    if(!chat||!note||note.length>2000||!devAgentApprovalView(part,messageId,chat.messages)?.active||this.interactionPending().size)return;
    await this.send('לגבי ההצעה ״'+actionCard(part).title+'״: '+note+'\nעדכן את ההצעה והצג כרטיס אישור חדש. אין לבצע את הפעולה בלי אישור מפורש בכרטיס החדש.');
    if(this.chat()===chat && chat.status!=='error')this.editingApproval.set(null);
  }
  approvalStatus(status:string) {return ({superseded:'ההצעה הוחלפה בעקבות המשך השיחה',denied:'הפעולה בוטלה',error:'הפעולה לא הושלמה. אפשר לתקן ולבקש הצעה חדשה.',completed:'הפעולה הושלמה',executing:'האישור נשלח; ממתינים לתוצאת הפעולה'} as Record<string,string>)[status]??'ממתין לאישור שלך';}

  readonly voice = new AgentVoice();
  private voiceContextSubscription?: Subscription;
  private voiceAuthSubscription?: Subscription;


  private readonly auth: DevAgentRequestAuth = {
    token: async () => await firstValueFrom(this.afAuth.idToken.pipe(take(1))),
    clientId: () => this.clientPanelService.getSelectedClientId(),
  };

  agentUserId() {
    return this.context()?.agentUserId ?? null;
  }

  get clientId() {
    return this.context()?.clientId ?? null;
  }

  // Whether the app switched client since the chat's context was read: the
  // chat is then locked, and a new one starts for the new client
  // (startSession), so nothing from the previous client is used under the
  // new one. Switching business within the same client keeps the chat.
  get contextChanged() {
    const context = this.context();

    return context !== null && context.clientId !== this.auth.clientId();
  }

  async ngOnInit() {
    this.conversationSubscription=this.conversationStore.changes.subscribe(change=>{const scope=this.scope(),chat=this.chat();if(!scope||!chat||this.contextChanged||change.key!==conversationKey(scope,chat.id))return;
      ++this.metadataGeneration;
      if(change.deleted){if(this.assistantPanel)this.exitPanel.emit();else{this.draft='';this.newChat();}}
      else if(change.name!==undefined){this.conversationName.set(change.name);this.titleEligible=false;}
    });
    this.voiceContextSubscription = this.clientPanelService.selectedClientId$.subscribe(() => this.voice.cancel());
    this.voiceAuthSubscription = this.afAuth.authState.subscribe(() => this.voice.cancel());
    await this.startSession();
    if (this.onboardingBusiness || this.assistantPanel) return;
    const id=this.query.get('classificationNotice');
    const owner = this.automation.context();
    if(id && uuidPattern.test(id) && owner) {
      try {
        const notice=await this.automation.notice(id);
        if(this.automation.context() === owner && this.chat())this.draft=`בדוק מחדש את התנועה של ${notice.display.merchant} מתאריך ${notice.display.date} בסך ${notice.display.amount} ${notice.display.currency}, בעסק ${notice.business_number}. מזהה ההתראה: ${notice.id}. הערת הסוכן: ${notice.question || notice.reason}.${notice.answer ? ` התשובה שכבר שמרתי: ${notice.answer}.` : ''} הצג כרטיס אישור עדכני לפני סיווג; אל תבצע שינוי בלי אישור בכרטיס.`;
      } catch {this.setupError.set('לא ניתן לפתוח את הודעת הסוכן. אפשר לחזור להגדרות ולנסות שוב.');}
    }
  }

  // Reads the agent's user for the app's current client, and starts a chat
  // for it.
  async startSession() {
    this.voice?.cancel();
    const started = performance.now();
    const generation = ++this.loadGeneration;
    this.loading.set('session');
    void this.chat()?.stop();
    this.chat.set(null);
    this.context.set(null);
    this.conversations.set([]);
    this.setupError.set(null);

    const live = { clientId: this.auth.clientId() };

    try {
      const response = await fetch(`${this.apiUrl}api/agent/fn/readAgentSession`, {
        headers: await devAgentHeaders(fixedContextAuth(this.auth, live)),
      });
      const body = await response.json();

      if (!response.ok || typeof body?.userId !== 'string') {
        throw new Error(`${response.status}: ${JSON.stringify(body)}`);
      }

      if (generation !== this.loadGeneration) return;
      if (live.clientId !== this.auth.clientId()) {
        void this.startSession();
        return;
      }
      this.recordStartup('session', started);
      this.context.set({ agentUserId: body.userId, ...live });
      if (!this.onboardingBusiness) void this.refreshConversations();
      const stored = this.onboardingBusiness
        ? localStorage.getItem(this.onboardingStorageKey(body.userId))
        : this.assistantPanel ? this.requestedConversation?.id : this.query.get('chat');

      if (stored && uuidPattern.test(stored)) {
        await this.openChat(stored);
      } else {
        this.newChat();
      }
    } catch (error) {
      if (generation !== this.loadGeneration) return;
      if (live.clientId !== this.auth.clientId()) {
        void this.startSession();
        return;
      }
      this.loading.set(null);
      this.setupError.set(
        this.assistantPanel ? 'לא ניתן להתחבר לצ׳אט כרגע. אפשר לנסות שוב.' : `The agent did not answer readAgentSession (${error instanceof Error ? error.message : String(error)}). ` +
          'Is the backend running with the agent built (npm run build in backend/agent) and its tables applied?',
      );
    }
  }

  ngOnDestroy() {
    this.conversationSubscription?.unsubscribe();
    this.voiceContextSubscription?.unsubscribe();
    this.voiceAuthSubscription?.unsubscribe();
    this.voice?.cancel();
    ++this.loadGeneration;
    void this.chat()?.stop();
  }

  // Return to the AI module, retaining an explicitly selected local backend.
  backToAi() {
    const api = devAgentApiOverride(this.query.get('api'));
    void this.router.navigate(['/ai'], { queryParams: api ? { api } : {} });
  }

  newChat() {
    this.voice?.cancel();
    const context = this.context();

    if (!context) {
      return;
    }

    if (this.contextChanged) {
      void this.startSession();
      return;
    }

    ++this.loadGeneration;
    void this.chat()?.stop();
    this.titleEligible=true;
    this.startChat(context, crypto.randomUUID(), []);
  }

  // Reopens a stored conversation from its messages, and follows its answer
  // when one is still running (GET chats/:id/stream; 204 when none is).
  async openChat(conversationId: string) {
    this.voice?.cancel();
    const context = this.context();

    if (!context) {
      return;
    }

    this.titleEligible=false;
    const generation = ++this.loadGeneration;
    const started = performance.now();
    void this.chat()?.stop();
    this.chat.set(null);
    this.loading.set('history');
    this.setupError.set(null);

    try {
      const messages = await readDevAgentConversation(
        this.apiUrl,
        fixedContextAuth(this.auth, context),
        context.agentUserId,
        conversationId,
      );
      if (generation !== this.loadGeneration || this.context() !== context) return;
      if (this.contextChanged) {
        this.loading.set(null);
        return;
      }
      const markers = messages.flatMap(message => message.parts.flatMap(part => {
        const record = part as unknown as {type:string;data?:{businessNumber?:unknown}};
        return record.type === 'data-onboardingContext' && typeof record.data?.businessNumber === 'string' ? [record.data.businessNumber] : [];
      }));
      const bound = markers[0];
      if (markers.some(business => business !== bound)) throw new Error('Conflicting stored interface');
      if (!this.onboardingBusiness && bound) {
        localStorage.setItem(this.onboardingStorageKey(context.agentUserId, bound), conversationId);
        this.loading.set(null);
        if(this.assistantPanel)this.exitPanel.emit();
        void this.router.navigate(['/agent/onboarding'], {queryParams: {businessNumber:bound}});
        return;
      }
      if (this.onboardingBusiness && messages.length && bound !== this.onboardingBusiness) throw new Error('Wrong stored interface');
      this.recordStartup('history', started);
      const chat = this.startChat(context, conversationId, messages);
      void chat.resumeStream();
    } catch (error) {
      if (generation !== this.loadGeneration || this.context() !== context) return;
      if (this.contextChanged) {
        this.loading.set(null);
        return;
      }
      this.setupError.set(
        `The conversation could not be opened (${error instanceof Error ? error.message : String(error)}). A new chat was started.`,
      );
      this.newChat();
    }
  }

  async refreshConversations() {
    const context = this.context();

    if (!context) {
      return;
    }

    try {
      const rows = await callDevAgentFunction(
        this.apiUrl,
        fixedContextAuth(this.auth, context),
        'listAgentChatConversations',
        { userId: context.agentUserId },
      );
      if (this.context() !== context || this.contextChanged) return;
      this.conversations.set(Array.isArray(rows) ? (rows as DevAgentConversationRow[]).slice(0, 200) : []);
    } catch {
      if (this.context() !== context || this.contextChanged) return;
      this.conversations.set([]);
    }
  }

  private startChat(context: DevAgentChatContext, conversationId: string, messages: UIMessage[]) {
    this.conversationName.set(null);
    this.titlePending=false;
    const metadata=++this.metadataGeneration;
    const scope=this.scope();
    if(scope && messages.length && !this.onboardingBusiness)void this.conversationStore.list(scope).then(rows=>{if(metadata===this.metadataGeneration&&this.chat()?.id===conversationId&&this.context()===context&&!this.contextChanged)this.conversationName.set(rows.find(row=>row.id===conversationId)?.name??null);}).catch(()=>{});
    this.pendingAnswers = new Set();
    this.questionDrafts.set({});this.editNotes.set({});this.editingApproval.set(null);this.interactionPending.set(new Set());
    this.followUpsPending = false;

    const auth = fixedContextAuth(this.auth, context);
    const generation = this.loadGeneration;
    const chat = createDevAgentChat({
      apiUrl: this.apiUrl,
      conversationId,
      agentUserId: context.agentUserId,
      locale: this.locale(),
      auth,
      messages,
      ...(this.onboardingBusiness && {onboarding: {businessNumber: this.onboardingBusiness}}),
      pendingAnswers: this.pendingAnswers,
      onData: (part) => {
        if (part.type === 'data-followUpsPending') {
          this.followUpsPending = true;
        }
      },
      onFinish: (outcome) => {
        if (generation !== this.loadGeneration || this.chat() !== chat || this.context() !== context || this.contextChanged) return;
        this.turnCompleted.emit({...outcome, text: this.latestAssistantText(chat)});
        this.scrollDown();
        void this.loadFollowUps(chat, auth);
        if (!this.onboardingBusiness) {
          void this.refreshConversations();
          if(!outcome.isError&&!outcome.isAbort&&!outcome.isDisconnect)void this.nameNewConversation(chat,context);
        }
      },
      onError: () => {
        if (this.chat() === chat) this.turnCompleted.emit({isError: true, isAbort: false, isDisconnect: false, text: ''});
        this.scrollDown();
      },
    });

    this.chat.set(chat);
    this.loading.set(null);
    // The conversation in the URL, so a reload reopens it.
    if (this.onboardingBusiness) {
      localStorage.setItem(this.onboardingStorageKey(context.agentUserId), conversationId);
    } else if (!this.assistantPanel) {
      void this.router.navigate([], {
        queryParams: { chat: conversationId },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
    this.scrollDown();

    return chat;
  }

  private async nameNewConversation(chat:Chat<UIMessage>,context:DevAgentChatContext){
    if(!this.titleEligible||this.titlePending||this.conversationName()||!this.latestAssistantText(chat).trim())return;
    this.titlePending=true;
    try{const name=await callDevAgentFunction(this.apiUrl,fixedContextAuth(this.auth,context),'nameAgentChatConversation',{userId:context.agentUserId,conversationId:chat.id},'POST');
      if(this.chat()!==chat||this.context()!==context||this.contextChanged)return;
      if(name){
        this.titleEligible=false;const scope=this.scope(),metadata=this.metadataGeneration;
        if(scope){const rows=await this.conversationStore.list(scope);const title=rows.find(row=>row.id===chat.id)?.name;
          if(title && metadata===this.metadataGeneration && this.chat()===chat && this.context()===context && !this.contextChanged)
            this.conversationStore.changes.next({key:conversationKey(scope,chat.id),name:title});
        }
      }
    }catch{if(this.chat()===chat)this.titleEligible=false;}
    finally{if(this.chat()===chat)this.titlePending=false;}
  }
  private onboardingStorageKey(userId: string, business = this.onboardingBusiness) {
    return 'keepintax:onboarding:' + userId + ':' + business;
  }
  latestAssistantText(chat = this.chat()): string {
    const message = chat?.messages.filter(message => message.role === 'assistant').at(-1);
    return message?.parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n') ?? '';
  }
  // Completed tool turns display only the final text step. Keep all action
  // parts and the stored transcript; interrupted/in-progress text stays visible.
  messageParts(message: UIMessage, chat: Chat<UIMessage>): MessagePart[] {
    if (this.diagnosticView || message.role !== 'assistant' ||
      (this.isLastMessage(chat, message) && (this.isBusy(chat) || chat.status === 'error'))) return message.parts;
    let boundary = -1;
    for (let index = message.parts.length - 1; index >= 0; index--) {
      const part = message.parts[index];
      if (part.type === 'step-start' || this.isTool(part)) { boundary = index; break; }
    }
    if (boundary < 0) return message.parts;
    const finalText = message.parts.slice(boundary + 1).filter(part => part.type === 'text' && part.text.trim());
    if (!finalText.length || finalText.some(part => part.type === 'text' && part.state === 'streaming')) return message.parts;
    return message.parts.filter((part, index) => part.type !== 'text' || index > boundary);
  }
  // Product chats show answers and user-facing actions, never raw runtime parts.
  // Filter the whole message too, so hidden tool/reasoning parts leave no bubble.
  hasVisibleMessageContent(message: UIMessage, chat: Chat<UIMessage>): boolean {
    if (this.diagnosticView) return true;
    return this.messageParts(message, chat).some(part => {
      if (part.type === 'text') return !!part.text.trim();
      if (part.type === 'data-followUps') return this.isLastMessage(chat, message) && this.followUps(part).length > 0;
      if (!this.isTool(part)) return false;
      const question = this.question(part);
      if (question) return !!question.question.trim() || question.options.length > 0;
      if (this.approvalView(part, message, chat) || this.documentDraft(part) || this.savedMemory(part)) return true;
      if (this.onboardingBusiness) {
        const tool = this.toolView(part);
        return tool.name === 'updateUserProfile' && (tool.state === 'output-error' ||
          (tool.state === 'output-available' && !!this.profileSaveMessage(tool.output)));
      }
      return false;
    });
  }
  waitingForResponse(chat: Chat<UIMessage>) {
    return this.isBusy(chat);
  }

  // The follow-ups an answer gets are written after it ends: fetched when
  // the stream said so (data-followUpsPending), and added to the answer as
  // the server stores them.
  private async loadFollowUps(chat: Chat<UIMessage>, auth: DevAgentRequestAuth) {
    if (!this.followUpsPending) {
      return;
    }
    this.followUpsPending = false;

    const answer = chat.messages.at(-1);

    if (answer?.role !== 'assistant') {
      return;
    }

    const questions = await fetchDevAgentFollowUps(this.apiUrl, auth, chat.id, answer.id);

    if (this.chat() === chat) {
      chat.messages = withDevAgentFollowUps(chat.messages, answer.id, questions);
      this.scrollDown();
    }
  }

  setLocale(locale: 'he' | 'en') {
    this.locale.set(locale);
    this.newChat();
  }

  private pendingStop?: { chat: Chat<UIMessage>; done: Promise<boolean> };

  async send(text = this.draft) {
    const chat = this.chat();
    const message = text.trim();
    const stopping = this.pendingStop;
    if (stopping?.chat === chat && !(await stopping.done)) return;
    if (this.chat() !== chat) return;

    if (!chat || !message || this.conversationLocked || this.isBusy(chat) || this.contextChanged || this.interactionPending().size) {
      return;
    }

    this.voice?.cancel();
    this.draft = '';
    try {
      await chat.sendMessage({text: message});
      if (this.chat() === chat && chat.status === 'error' && !this.draft.trim()) this.draft = message;
    } catch {
      if (this.chat() === chat && !this.draft.trim()) this.draft = message;
      this.setupError.set('לא הצלחנו לשלוח את ההודעה. אפשר לנסות שוב.');
    }
    this.scrollDown();
  }

  async startVoice() {
    const chat = this.chat();
    const context = this.context();
    if (!chat || !context || this.conversationLocked || this.isBusy(chat) || this.contextChanged || this.loading() || this.interactionPending().size) return;
    await this.voice.start({
      locale: this.locale(),
      current: () => this.chat() === chat && this.context() === context && !this.contextChanged && !this.conversationLocked && !this.isBusy(chat),
      key: async () => {
        const key = await callDevAgentFunction(this.apiUrl, fixedContextAuth(this.auth, context),
          'createAgentChatDictationKey', { userId: context.agentUserId }, 'POST');
        if (typeof key !== 'string' || !key) throw new Error('Voice unavailable');
        return key;
      },
      send: text => {
        if(this.conversationLocked || this.chat()!==chat || this.contextChanged || this.interactionPending().size)return;
        // Voice does not consume or overwrite an unrelated typed draft.
        void chat.sendMessage({ text });
        this.scrollDown();
      },
    });
  }

  // A pressed follow-up: its text, sent as a press (the server checks it
  // against the stored follow-ups and records the origin; it writes nothing).
  sendFollowUp(question: string) {
    const chat = this.chat();

    if (!chat || this.conversationLocked || this.isBusy(chat) || this.contextChanged || this.interactionPending().size) {
      return;
    }

    this.voice?.cancel();
    void chat.sendMessage({ text: question }, { body: { origin: 'follow-up' } });
    this.scrollDown();
  }

  // A pressed button of an open question: the page answers the call with the
  // option's value, and the answer continues (the server accepts only the
  // question's own values, once).
  async answerQuestion(view: DevAgentQuestionView, option: DevAgentQuestionOption): Promise<void> {
    if (!view.options.some(item=>item.value===option.value)) return;
    await this.submitQuestion(view,{value:option.value,label:option.label});
  }

  // The "saved" notice's undo: forgets the memory the agent saved.
  async undoMemory(memory: DevAgentSavedMemory) {
    const context = this.context();

    if (!context) {
      return;
    }

    try {
      await callDevAgentFunction(
        this.apiUrl,
        fixedContextAuth(this.auth, context),
        'deleteAgentMemory',
        { userId: context.agentUserId, memoryId: memory.memoryId },
        'POST',
      );
      this.undoneMemories.set(new Set([...this.undoneMemories(), memory.memoryId]));
    } catch (error) {
      this.setupError.set(`Undo failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // After a refused answer (a stale or repeated press), the stored
  // conversation is the truth: read it again.
  reloadChat() {
    const chat = this.chat();

    if (chat) {
      void this.openChat(chat.id);
    }
  }

  question(part: MessagePart) {
    return devAgentQuestionView(part);
  }

  savedMemory(part: MessagePart) {
    return devAgentSavedMemory(part);
  }

  onComposerKey(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      this.send();
    }
  }

  stop(): Promise<boolean> {
    const chat = this.chat();
    const context = this.context();
    if (!chat || !context) return Promise.resolve(true);
    if(this.pendingStop?.chat===chat)return this.pendingStop.done;
    const auth = fixedContextAuth(this.auth, context);
    const done = (async () => {
      try {
        // Disconnect locally now; the next send waits for server cancellation.
        await chat.stop();
        const response = await fetch(
          this.apiUrl + 'api/agent/chats/' + encodeURIComponent(chat.id) + '/stop',
          { method: 'POST', headers: await devAgentHeaders(auth) },
        );
        if (!response.ok) throw new Error('Stop failed: ' + response.status);
        return true;
      } catch {
        if (this.chat() === chat) this.setupError.set('לא הצלחנו לעצור את התשובה בשרת. נסה לעצור שוב.');
        return false;
      }
    })();
    const pending = { chat, done };
    this.pendingStop = pending;
    void done.then(() => { if (this.pendingStop === pending) this.pendingStop = undefined; });
    return done;
  }

  readonly classificationModes = signal<Record<string, boolean>>({});

  classificationSingle(approvalId: string, card: ClassificationCard) {
    return this.classificationModes()[approvalId] ?? card.isSingleUpdate ?? true;
  }

  setClassificationSingle(approvalId: string, checked: boolean) {
    this.classificationModes.update(modes => ({...modes, [approvalId]: checked}));
  }

  approvalView(part: MessagePart, message: UIMessage, chat: Chat<UIMessage>) {
    return devAgentApprovalView(part, message.id, chat.messages);
  }

  requestFreshClassification(card: ClassificationCard, single: boolean) {
    this.setupError.set(null);
    this.send('הצג כרטיס אישור חדש ועדכני בעסק ' + card.businessNumber + ' לתנועה ' + card.merchant + ' מתאריך ' + card.date + ' בסך ' + Math.abs(card.amount) + ' ' + card.currency + ', לסיווג ' + card.category + ' / ' + card.subCategory + (single ? ' באופן חד פעמי.' : ' כסיווג קבוע.') + ' בדוק את המצב הנוכחי ואל תבצע שינוי בלי אישור חדש בכרטיס.');
  }

  async answerApproval(approvalId: string, approved: boolean, card: ClassificationCard | null = null, messageId?: string) {
    const chat = this.chat();
    if (!chat || this.conversationLocked || this.isBusy(chat) || this.contextChanged || this.interactionPending().size || (approved && this.hasOpenQuestion(chat))) return;
    if (messageId !== undefined) {
      const message = chat.messages.find(item => item.id === messageId);
      const part = message?.parts.find(item => (item as unknown as {approval?: {id?: string}}).approval?.id === approvalId);
      if (!part || !devAgentApprovalView(part, messageId, chat.messages)?.active) {
        this.setupError.set('כרטיס האישור הזה כבר אינו פעיל כי השיחה המשיכה. בקש כרטיס עדכני; לא בוצעה פעולה מהלחיצה הזו.');
        return;
      }
      if (approved && (!actionCard(part,chat.messages).supported || (this.toolView(part).name==='classifyTransaction' && !card))) return;
    }
    this.setupError.set(null);
    this.interactionPending.set(new Set([approvalId]));
    try { await chat.addToolApprovalResponse(classificationApprovalDecision(
      approvalId, approved, card, card ? this.classificationSingle(approvalId, card) : true,
    )); } catch { this.setupError.set('לא הצלחנו לשלוח את ההחלטה. יש לבדוק את מצב הפעולה לפני ניסיון נוסף.'); }
    finally { if(this.chat()===chat)this.interactionPending.set(new Set()); }
  }

  isBusy(chat: Chat<UIMessage>) {
    return chat.status === 'submitted' || chat.status === 'streaming';
  }

  profileSaveMessage(output: unknown): string | null {
    if (!output || typeof output !== 'object' || !('version' in output) || !('profileOperation' in output)) return null;
    const version = output.version as {person?:unknown;business?:unknown};
    if (!version || !Number.isInteger(version.person) || !Number.isInteger(version.business)) return null;
    if (output.profileOperation === 'forget_facts' || output.profileOperation === 'forget_all') return 'המידע נמחק מהזיכרון';
    return output.profileOperation === 'share' || output.profileOperation === 'defer' ? 'הפרטים נשמרו' : null;
  }

  isTool(part: MessagePart) {
    return part.type.startsWith('tool-') || part.type === 'dynamic-tool';
  }

  classificationCard = classificationCard;

  toolView(part: MessagePart): ToolPartView {
    const tool = part as unknown as {
      type: string;
      toolName?: string;
      state: string;
      input?: unknown;
      output?: unknown;
      errorText?: string;
      approval?: { id: string };
    };

    return {
      name: tool.toolName ?? tool.type.replace(/^tool-/, ''),
      state: tool.state,
      input: tool.input,
      output: tool.output,
      errorText: tool.errorText ?? null,
      approvalId: tool.state === 'approval-requested' ? tool.approval?.id ?? null : null,
    };
  }

  followUps(part: MessagePart): string[] {
    return devAgentFollowUps(part);
  }

  // Follow-ups show only under the newest answer, as in the template.
  isLastMessage(chat: Chat<UIMessage>, message: UIMessage) {
    return chat.messages.at(-1)?.id === message.id;
  }

  documentDraft(part: MessagePart): {draftId:number;businessNumber:string;recipientName:string} | null {
    return devAgentDocumentDraft(part);
  }

  openDocumentDraft(draft: {draftId:number;businessNumber:string}) {
    if (this.contextChanged) return;
    void this.router.navigate(['/doc-create'], {queryParams:{draftId:draft.draftId,businessNumber:draft.businessNumber}});
  }

  json(value: unknown) {
    return JSON.stringify(value ?? null, null, 2);
  }

  text(part: MessagePart) {
    return (part as { text?: string }).text ?? '';
  }

  private scrollDown() {
    setTimeout(() => {
      const element = this.scroller?.nativeElement;
      element?.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
    });
  }
}
