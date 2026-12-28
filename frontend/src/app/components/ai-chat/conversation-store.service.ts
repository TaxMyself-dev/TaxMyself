import { Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { callDevAgentFunction, devAgentHeaders, DevAgentChatContext, DevAgentRequestAuth } from '../../pages/dev-agent/dev-agent-chat';
export interface ConversationRow {id:string;name:string|null;firstText?:string|null;createdAt:string;hasMessages?:boolean;}
export interface ConversationScope {apiUrl:string;auth:DevAgentRequestAuth;context:DevAgentChatContext;}
export function conversationLabel(row: Pick<ConversationRow,'name'|'firstText'>):string {return row.name?.trim() || row.firstText?.trim().slice(0,60) || 'שיחה חדשה';}
export function conversationKey(scope:ConversationScope,id:string):string {return JSON.stringify([scope.apiUrl,scope.context.agentUserId,scope.context.clientId,id]);}
@Injectable({providedIn:'root'})
export class ConversationStore {
 readonly changes=new Subject<{key:string;name?:string;deleted?:boolean}>();
 readonly deleting=signal<ReadonlySet<string>>(new Set());
 async list(scope:ConversationScope,filters:{business?:string;unassigned?:boolean;words?:string}={}):Promise<ConversationRow[]> {const rows=await callDevAgentFunction(scope.apiUrl,scope.auth,'listAgentChatConversations',{userId:scope.context.agentUserId,...filters});return Array.isArray(rows)?rows as ConversationRow[]:[];}
 async rename(scope:ConversationScope,id:string,name:string):Promise<void>{
  name=name.trim();if(!name || name.length>120)throw new Error('INVALID_NAME');
  await callDevAgentFunction(scope.apiUrl,scope.auth,'changeAgentChatConversation',{userId:scope.context.agentUserId,conversationId:id,change:{name}},'POST');
  this.changes.next({key:conversationKey(scope,id),name});
 }
 async remove(scope:ConversationScope,id:string):Promise<void>{
  const key=conversationKey(scope,id);if(this.deleting().has(key))return;
  this.deleting.update(keys=>new Set([...keys,key]));
  try {
   const response=await fetch(scope.apiUrl+'api/agent/chats/'+encodeURIComponent(id)+'/stop',{method:'POST',headers:await devAgentHeaders(scope.auth)});
   if(!response.ok)throw new Error('STOP_FAILED');
   await callDevAgentFunction(scope.apiUrl,scope.auth,'deleteAgentChatConversation',{userId:scope.context.agentUserId,conversationId:id},'POST');
   this.changes.next({key,deleted:true});
  } finally {this.deleting.update(keys=>{const next=new Set(keys);next.delete(key);return next;});}
 }
}
