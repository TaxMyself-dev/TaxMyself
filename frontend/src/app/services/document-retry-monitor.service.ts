import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Subject, timer } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { tap, shareReplay, timeout, finalize } from 'rxjs/operators';
import { MessageService } from 'primeng/api';
import { AuthService } from './auth.service';
import { ArchivedItem, DriveDocsService } from './drive-docs.service';
import { RetryIdentity, RetryStatus } from './document-retry';
export interface MonitoredRetry { owner: string; business: string; fileId: string; tracking: RetryIdentity; row?: ArchivedItem; }
const identityKey = (t: RetryIdentity) => t.importId ? 'import:'+t.importId : 'job:'+t.jobId;
@Injectable({providedIn:'root'})
export class DocumentRetryMonitor {
  private readonly drive=inject(DriveDocsService);
  private readonly auth=inject(AuthService);
  private readonly messages=inject(MessageService);
  private readonly destroy=inject(DestroyRef);
  readonly active=signal<MonitoredRetry[]>([]);
  readonly unavailable=signal<string[]>([]);
  readonly completed=new Subject<MonitoredRetry & {outcome:RetryStatus['outcome']}>();
  private readonly polling=new Set<string>();
  private readonly storageKey='keepintax.document-retry-monitor.v1';
  constructor() {
    try { const saved=JSON.parse(sessionStorage.getItem(this.storageKey)||'[]'); if(Array.isArray(saved))this.active.set(saved.filter(r=>r?.owner && r?.business && r?.fileId && (r?.tracking?.importId || r?.tracking?.jobId)).slice(0,100)); } catch {}
    timer(0,3000).pipe(takeUntilDestroyed(this.destroy)).subscribe(()=>this.poll());
  }
  owner() { return this.auth.getCurrentAuthUser()?.uid || ''; }
  rows(business:string) { const owner=this.owner(); return this.active().filter(r=>r.owner===owner && r.business===business); }
  request(business:string,fileIds:string[],rows:ArchivedItem[],freshAnalysis=false) {
    const owner=this.owner();
    return (freshAnalysis?this.drive.retryProcessing(business,fileIds,true):this.drive.retryProcessing(business,fileIds)).pipe(tap({
      next:result=>{if(this.owner()===owner)for(const item of result.results)if(item.tracking && ['REQUEUED','RESUMED','EXISTING_RESULT','ALREADY_ACTIVE'].includes(item.status))this.follow(business,item.fileId,item.tracking,rows.find(row=>row.driveFileId===item.fileId));},
      error:()=>{if(this.owner()===owner)this.messages.add({key:'br',severity:'error',summary:'העיבוד לא חודש',detail:'לא ניתן היה להחזיר את המסמך לעיבוד. אפשר לנסות שוב.',life:10000});}
    }),shareReplay({bufferSize:1,refCount:false}));
  }
  follow(business:string,fileId:string,tracking:RetryIdentity,row?:ArchivedItem) {
    const owner=this.owner(); if(!owner)return;
    if(this.active().some(r=>r.owner===owner && r.business===business && identityKey(r.tracking)===identityKey(tracking)))return;
    this.active.update(rows=>[...rows,{owner,business,fileId,tracking,row}]);this.save();this.poll();
  }
  private save() { try { sessionStorage.setItem(this.storageKey,JSON.stringify(this.active())); } catch {} }
  poll() {
    if(!this.auth.authReady())return;
    const owner=this.owner();
    if(!owner) { this.active.set([]);this.unavailable.set([]);this.save();return; }
    if(this.active().some(r=>r.owner!==owner)){this.active.update(rows=>rows.filter(r=>r.owner===owner));this.save();}
    for(const business of new Set(this.active().map(r=>r.business))) {
      const key=owner+':'+business;if(this.polling.has(key))continue;
      const batch=this.rows(business).slice(0,100);if(!batch.length)continue;
      this.polling.add(key);
      this.drive.retryProcessingStatus(business,batch.map(r=>r.tracking)).pipe(timeout(15000),finalize(()=>this.polling.delete(key)),takeUntilDestroyed(this.destroy)).subscribe({
        next:statuses=>{
          if(this.owner()!==owner)return;
          this.unavailable.update(values=>values.filter(v=>v!==business));
          for(const status of statuses) {
            if(status.outcome==='RUNNING')continue;
            const item=batch.find(r=>identityKey(r.tracking)===identityKey(status.tracking));
            if(!item || !this.active().includes(item))continue;
            this.active.update(rows=>rows.filter(r=>r!==item));this.save();
            const details:Record<string,string>={CLEANUP_FAILED:'הניתוח הסתיים, אך הסרת המסמך הלא־חשבונאי לא הושלמה. נדרש טיפול.',AWAITING_APPROVAL:'הניתוח הסתיים. המסמך ממתין לבדיקה ואישור.',COMPLETED:'ניתוח המסמך הסתיים בהצלחה.',NOT_ACCOUNTING:'המסמך זוהה כלא־חשבונאי והוסר אוטומטית.',FAILED:'הניתוח החוזר נכשל. המסמך נשמר ואפשר לנסות שוב או לאשר ידנית.',PASSWORD_REQUIRED:'המסמך נעול בסיסמה. יש להעלות עותק פתוח.',INVALID_FILE:'לא ניתן לקרוא את הקובץ. יש להעלות קובץ חלופי.',LIMIT_EXCEEDED:'המסמך חורג ממגבלת הניתוח. אפשר לצפות בו ולאשר ידנית.',UNAVAILABLE:'המסמך אינו זמין למעקב. לא ניתן לאמת את תוצאת הניתוח.'};
            const success=['AWAITING_APPROVAL','COMPLETED','NOT_ACCOUNTING'].includes(status.outcome);
            this.messages.add({key:'br',severity:success?'success':status.outcome==='UNAVAILABLE'?'warn':'error',summary:success?'הניתוח החוזר הסתיים':'עדכון ניתוח חוזר',detail:(item.row?.name ? item.row.name+' — ' : '')+details[status.outcome],life:10000});
            this.completed.next({...item,outcome:status.outcome});
          }
        },
        error:()=>{if(this.owner()===owner)this.unavailable.update(values=>values.includes(business)?values:[...values,business]);}
      });
    }
  }
}
