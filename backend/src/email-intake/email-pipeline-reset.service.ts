import { Injectable, ConflictException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';
import { EmailPipelineStore, PipelineRun, jsonValue } from './email-pipeline.store';
import { GoogleDriveService } from '../google-drive/google-drive.service';
import { EmailMessageCache } from '../integrations/providers/email-message-cache';
import { safePipelineError } from './email-pipeline.policy';

interface DriveResetPlan { files: {id:string;trashed:boolean}[]; preserved: {fileId:string;importId:number;protectedId:number}[]; }
interface Graph { imports: any[]; jobs: any[]; extracted: any[]; protected: any[]; references: number; }
export function assertResetGraph(graph: Graph, automaticRemovalClaims: ReadonlySet<number> = new Set()) {
  if (graph.references) throw new ConflictException('RESET_SHARED_OR_FINANCIAL_REFERENCE');
  if ([...graph.imports, ...graph.extracted, ...graph.protected].some(r => Number(r.preexisting))) throw new ConflictException('RESET_PREEXISTING_DATA');
  if ([...graph.imports, ...graph.jobs, ...graph.protected].some(r => Number(r.lease_live))) throw new ConflictException('RESET_WORK_STILL_ACTIVE');
  if (graph.jobs.some(r => r.state === 'UNKNOWN')) throw new ConflictException('RESET_UNKNOWN_AI_REQUIRES_REVIEW');
  if (graph.imports.some(r => r.email_ai_state === 'UNKNOWN' || r.email_error_code === 'AI_UNKNOWN_OUTCOME')) throw new ConflictException('RESET_UNKNOWN_AI_REQUIRES_REVIEW');
  if (graph.jobs.some(r => ['READY','UPLOADING','PREPARING','IN_FLIGHT','RESULT_SAVED','COMPLETING'].includes(r.state))) throw new ConflictException('RESET_WORK_STILL_ACTIVE');
  if (graph.imports.some(r => r.email_work_state === 'STAGING')) throw new ConflictException('RESET_UPLOAD_REQUIRES_RECOVERY');
  if (graph.extracted.some(r => r.confirmed_expense_id || r.matched_transaction_id)) throw new ConflictException('RESET_SHARED_OR_FINANCIAL_REFERENCE');
  if (graph.extracted.some(r => !['processing','pending_review','error','no_invoice_found'].includes(r.status) &&
    !(r.status === 'rejected' && r.deleted_at && r.rejection_reason == null && automaticRemovalClaims.has(Number(r.id))))) throw new ConflictException('RESET_DOCUMENT_ALREADY_REVIEWED');
  const ids = new Set(graph.extracted.map(r => Number(r.id)));
  if (graph.extracted.some(r => r.paired_with_document_id && !ids.has(Number(r.paired_with_document_id)))) throw new ConflictException('RESET_SHARED_OR_FINANCIAL_REFERENCE');
}

@Injectable()
export class EmailPipelineResetService {
  constructor(readonly store: EmailPipelineStore, readonly drive: GoogleDriveService) {}
  private async graph(run: PipelineRun, manager: EntityManager): Promise<Graph> {
    const q = (sql: string, params: any[] = []) => this.store.query(sql, params, manager);
    const imports = await q('SELECT d.*,d.created_at<r.started_at preexisting,(d.email_lease_token IS NOT NULL AND d.email_lease_expires_at>UTC_TIMESTAMP(3)) lease_live FROM imported_documents d JOIN email_pipeline_runs r ON r.id=d.email_run_id WHERE r.id=? AND d.firebase_id=? FOR UPDATE', [run.id, run.owner]);
    const jobs = await q("SELECT *,lease_token IS NOT NULL AND lease_expires_at>UTC_TIMESTAMP(3) lease_live FROM document_processing_jobs WHERE owner=? AND JSON_UNQUOTE(JSON_EXTRACT(context_json,'$.pipelineRunId'))=? FOR UPDATE", [run.owner, run.id]);
    const claimIds = jobs.map(r => r.claim_id).filter(Boolean), fileIds = imports.map(r => r.drive_file_id).filter(Boolean);
    const predicates: string[] = [], params: any[] = [run.id, run.owner];
    if (claimIds.length) { predicates.push('e.id IN (?)'); params.push(claimIds); }
    if (fileIds.length) { predicates.push('BINARY e.drive_file_id IN (?)'); params.push(fileIds); }
    const extracted = predicates.length ? await q('SELECT e.*,e.created_at<r.started_at preexisting FROM extracted_document e JOIN user u ON u.`index`=e.user_id JOIN email_pipeline_runs r ON r.owner=u.firebaseId WHERE r.id=? AND u.firebaseId=? AND (' + predicates.join(' OR ') + ') FOR UPDATE', params) : [];
    const importIds = imports.map(r => r.id), extractedIds = extracted.map(r => r.id);
    const protectedRows = importIds.length ? await q('SELECT p.*,p.created_at<r.started_at preexisting,(p.lease_token IS NOT NULL AND p.lease_expires_at>UTC_TIMESTAMP(3)) lease_live FROM protected_documents p JOIN email_pipeline_runs r ON r.id=? WHERE p.original_import_id IN (?) AND p.firebase_id=? FOR UPDATE', [run.id, importIds, run.owner]) : [];
    let references = 0;
    const count = async (sql: string, values: any[]) => { const [row] = await q(sql, values); references += Number(row.n); };
    if (importIds.length) {
      await count('SELECT COUNT(*) n FROM email_import_items WHERE imported_document_id IN (?) AND run_id<>?', [importIds, run.id]);
      await count('SELECT COUNT(*) n FROM document_replacement_operations WHERE replacement_import_id IN (?)', [importIds]);
    }
    if (protectedRows.length) await count('SELECT COUNT(*) n FROM document_replacement_operations WHERE protected_id IN (?)', [protectedRows.map(r => r.id)]);
    if (fileIds.length) {
      await count('SELECT COUNT(*) n FROM imported_documents WHERE BINARY drive_file_id IN (?) AND id NOT IN (?)', [fileIds, importIds]);
      await count("SELECT COUNT(*) n FROM document_processing_jobs WHERE BINARY drive_file_id IN (?) AND NOT(owner=? AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(context_json,'$.pipelineRunId')),'')=?)", [fileIds, run.owner, run.id]);
      await count('SELECT COUNT(*) n FROM extracted_document WHERE BINARY drive_file_id IN (?)' + (extractedIds.length ? ' AND id NOT IN (?)' : ''), extractedIds.length ? [fileIds, extractedIds] : [fileIds]);
      await count('SELECT COUNT(*) n FROM imported_email_files WHERE BINARY drive_file_id IN (?)', [fileIds]);
    }
    if (extractedIds.length) {
      await count('SELECT COUNT(*) n FROM expense WHERE source_document_id IN (?)', [extractedIds]);
      await count('SELECT COUNT(*) n FROM slim_transactions WHERE matched_document_id IN (?) OR reviewDispositionDocumentId IN (?)', [extractedIds, extractedIds]);
      await count('SELECT COUNT(*) n FROM extracted_document WHERE paired_with_document_id IN (?) AND id NOT IN (?)', [extractedIds, extractedIds]);
    }
    return { imports, jobs, extracted, protected: protectedRows, references };
  }
  private automaticRemovalClaims(graph: Graph): ReadonlySet<number> {
    const completedClaims = new Set(graph.jobs.filter(job => job.state === 'COMPLETED').map(job => Number(job.claim_id)));
    return new Set(graph.imports
      .filter(row => row.email_work_state === 'DELETED' && row.email_decision === 'NOT_ACCOUNTING' &&
        row.email_deleted_at && !row.drive_file_id && completedClaims.has(Number(row.email_claim_id)))
      .map(row => Number(row.email_claim_id)));
  }

  private async validateDriveTargets(run: PipelineRun, graph: Graph, fence: () => Promise<void>, preserveHistoricalProtected = false): Promise<DriveResetPlan> {
    const targets = new Map<string, Set<string>>();
    for (const row of graph.imports) if (row.drive_file_id) targets.set(row.drive_file_id, new Set(row.email_upload_tag ? [row.email_upload_tag] : []));
    for (const row of graph.protected) if (row.original_drive_id) {
      if (!targets.has(row.original_drive_id)) targets.set(row.original_drive_id, new Set());
      targets.get(row.original_drive_id)!.add('root-' + row.id);
    }
    const plan: DriveResetPlan = { files: [], preserved: [] };
    if (!targets.size) return plan;
    const rootId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
    if (!rootId) throw Error('RESET_DRIVE_ROOT_UNCONFIGURED');
    const root = await this.drive.getIntakeFileMetadata(rootId);
    if (root.mimeType !== 'application/vnd.google-apps.folder' || !/(?:^|[-_\s])(?:dev|test)(?:$|[-_\s])/i.test(root.name || '')) throw Error('RESET_DRIVE_ROOT_NOT_DEV');
    const parentsCache = new Map<string, string[]>();
    for (const [fileId,tags] of targets) {
      await fence();
      const metadata = await this.drive.getIntakeFileMetadata(fileId);
      const createdAt = Date.parse(metadata.createdTime || '');
      if (metadata.mimeType === 'application/vnd.google-apps.folder' || !tags.has(metadata.appProperties?.keepintaxProtectedOperation) || !Number.isFinite(createdAt)) throw Error('RESET_DRIVE_IDENTITY_UNCONFIRMED');
      let parents = metadata.parents || [];
      const seen = new Set<string>();
      for (let depth=0; !parents.includes(rootId) && parents.length===1 && depth<12; depth++) {
        if (seen.has(parents[0])) break;
        seen.add(parents[0]);
        const parent = parents[0];
        if (!parentsCache.has(parent)) parentsCache.set(parent, (await this.drive.getIntakeFileMetadata(parent)).parents || []);
        parents = parentsCache.get(parent) || [];
      }
      if (!parents.includes(rootId)) throw Error('RESET_DRIVE_OUTSIDE_DEV');
      if (createdAt < new Date(run.started_at).getTime()) {
        const roots = graph.protected.filter(row => row.original_drive_id === fileId);
        const linked = graph.imports.filter(row => row.drive_file_id === fileId);
        const [rootRow] = roots;
        const [importRow] = linked;
        if (!preserveHistoricalProtected || metadata.trashed || metadata.mimeType !== 'application/pdf' ||
          roots.length !== 1 || linked.length !== 1 || rootRow.status !== 'PASSWORD_REQUIRED' ||
          importRow.email_work_state !== 'PASSWORD_REQUIRED' || importRow.email_claim_id != null ||
          String(rootRow.original_import_id) !== String(importRow.id) || !rootRow.content_hash ||
          rootRow.content_hash !== importRow.content_hash ||
          metadata.appProperties?.keepintaxProtectedOperation !== 'root-' + rootRow.id ||
          graph.extracted.some(row => row.drive_file_id === fileId) ||
          graph.jobs.some(row => row.drive_file_id === fileId)) {
          throw Error('RESET_DRIVE_IDENTITY_UNCONFIRMED');
        }
        plan.preserved.push({fileId,importId:importRow.id,protectedId:rootRow.id});
        continue;
      }
      plan.files.push({id:fileId,trashed:!!metadata.trashed});
    }
    return plan;
  }

  private async record(id: string, outcome: string, details: any, manager?: EntityManager) {
    await this.store.query("INSERT INTO email_pipeline_events (run_id,stage,outcome,details_json) VALUES (?,'RESET',?,?)", [id, outcome, JSON.stringify(details)], manager);
  }
  async reset(owner: string, id: string, body: { trashDrive?: boolean; confirm?: boolean }, expectedPlan?: DriveResetPlan) {
    if (process.env.NODE_ENV === 'production' || process.env.COMPOSIO_ENVIRONMENT !== 'dev') throw new ForbiddenException('RESET_DEV_ONLY');
    if (!body || body.confirm !== true || (body.trashDrive !== undefined && typeof body.trashDrive !== 'boolean') || Object.keys(body).some(k => !['confirm','trashDrive'].includes(k))) throw new BadRequestException('RESET_EXPLICIT_CONFIRMATION_REQUIRED');
    const [identity] = await this.store.query('SELECT DATABASE() db');
    const isolatedMailDb = identity?.db === 'keepintax-dev-ob-mail' &&
      process.env.DB_DATABASE === identity.db && process.env.LOCAL_EMAIL_JOBS === 'true';
    if (identity?.db !== 'keepintax-dev' && !isolatedMailDb) throw new ForbiddenException('RESET_DEV_ONLY');
    const isolatedDriveReset = isolatedMailDb && body.trashDrive === true &&
      process.env.EMAIL_PIPELINE_LOCAL_DRIVE_RESET_RUN_ID === id;
    if (isolatedMailDb && body.trashDrive && !isolatedDriveReset) throw new ForbiddenException('RESET_DRIVE_DISABLED_FOR_ISOLATED_DB');
    const run = await this.store.owned(id, owner);
    if (run.state === 'RESET') return { id, alreadyReset: true };
    if (expectedPlan && !isolatedDriveReset) throw new ForbiddenException('RESET_DRIVE_PLAN_OUTSIDE_ISOLATED_RUN');
    const samePlan = (a: DriveResetPlan, b: DriveResetPlan) =>
      JSON.stringify(a.files.map(file => file.id).sort()) === JSON.stringify(b.files.map(file => file.id).sort()) &&
      JSON.stringify(a.preserved.map(item => JSON.stringify(item)).sort()) === JSON.stringify(b.preserved.map(item => JSON.stringify(item)).sort());
    const preflight = isolatedDriveReset
      ? await this.validateDriveTargets(run, await this.store.db.transaction(manager => this.graph(run, manager)), async () => {}, true)
      : undefined;
    if (expectedPlan && (!preflight || !samePlan(expectedPlan, preflight))) throw new ConflictException('RESET_DRIVE_INVENTORY_CHANGED');
    const preserveImports = preflight?.preserved.map(item => item.importId) ?? [];
    const preserveProtected = new Set(preflight?.preserved.map(item => String(item.protectedId)));
    const importExclusion = preserveImports.length ? ' AND id NOT IN (?)' : '';
    const importScope = preserveImports.length ? [id, owner, preserveImports] : [id, owner];
    const report = await this.store.report(id, owner);
    const token = randomUUID(); let initial: Graph;
    let automaticRemovalClaims: ReadonlySet<number>;
    await this.store.db.transaction(async manager => {
      const [current] = await this.store.query('SELECT *,lease_token IS NOT NULL AND lease_expires_at>UTC_TIMESTAMP(3) lease_live FROM email_pipeline_runs WHERE id=? AND owner=? FOR UPDATE', [id, owner], manager);
      if (current.state === 'RUNNING' || Number(current.lease_live)) throw new ConflictException('RESET_WORK_STILL_ACTIVE');
      if (!['PAUSED','COMPLETE','ATTENTION','FAILED','CANCELLED','EXPIRED','RESET_FAILED','RESETTING'].includes(current.state)) throw new ConflictException('RESET_STATE_CHANGED');
      initial = await this.graph(run, manager);
      automaticRemovalClaims = isolatedDriveReset ? this.automaticRemovalClaims(initial) : new Set();
      assertResetGraph(initial, automaticRemovalClaims);
      const snapshots = await this.store.query("SELECT id FROM email_pipeline_events WHERE run_id=? AND outcome='REPORT_SNAPSHOT' LIMIT 1", [id], manager);
      if (!snapshots.length) { const { events, nextCursor, ...snapshot } = report; await this.record(id, 'REPORT_SNAPSHOT', { report: snapshot }, manager); }
      await this.record(id, 'RESET_STARTED', { trashDrive: body.trashDrive === true }, manager);
      await this.store.query("UPDATE email_pipeline_runs SET state='RESETTING',lease_token=?,lease_expires_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE) WHERE id=? AND owner=?", [token, id, owner], manager);
      await this.store.query("UPDATE email_import_runs SET pull_state='DIAGNOSTIC_END',processing_state='ATTENTION',error_code='TEST_RESET',lease_token=NULL,lease_expires_at=NULL,integration_finalized_at=COALESCE(integration_finalized_at,UTC_TIMESTAMP(3)) WHERE id=? AND firebase_id=?", [id, owner], manager);
      await this.store.query("UPDATE imported_documents SET email_work_state='PIPELINE_RESETTING',email_lease_token=NULL,email_lease_expires_at=NULL WHERE email_run_id=? AND firebase_id=?" + importExclusion, importScope, manager);
    });
    const restore = new Set<string>(); let heartbeat: Promise<any> | undefined; let leaseError: any;
    const timer = setInterval(() => { if (heartbeat) return; heartbeat = this.store.query("UPDATE email_pipeline_runs SET lease_expires_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE) WHERE id=? AND owner=? AND state='RESETTING' AND lease_token=?", [id, owner, token]).then(r => { if (r.affectedRows !== 1) throw Error('RESET_LEASE_LOST'); }).catch(e => { leaseError=e; }).finally(()=>{heartbeat=undefined;}); }, 20000); timer.unref();
    const fence = async () => { if (leaseError) throw leaseError; const [row] = await this.store.query("SELECT id FROM email_pipeline_runs WHERE id=? AND owner=? AND state='RESETTING' AND lease_token=? AND lease_expires_at>UTC_TIMESTAMP(3)", [id, owner, token]); if (!row) throw new ConflictException('RESET_LEASE_LOST'); };
    try {
      let driveFileCount = new Set([...initial.imports.map(row => row.drive_file_id), ...initial.protected.map(row => row.original_drive_id)].filter(Boolean)).size;
      if (body.trashDrive) {
        const plan = await this.validateDriveTargets(run, initial, fence, isolatedDriveReset);
        if (preflight && !samePlan(preflight, plan)) throw Error('RESET_DRIVE_INVENTORY_CHANGED');
        const validated = plan.files;
        driveFileCount = validated.length;
        const previousIntents = await this.store.query("SELECT details_json FROM email_pipeline_events WHERE run_id=? AND outcome='RESET_DRIVE_INTENT'", [id]);
        const validatedIds = new Set(validated.map(file => file.id));
        for (const event of previousIntents) { const value=jsonValue(event.details_json); if (validatedIds.has(value.fileId)) restore.add(value.fileId); }
        for (const file of validated) {
          await fence();
          if (!file.trashed) { await this.record(id,'RESET_DRIVE_INTENT',{fileId:file.id}); restore.add(file.id); await this.drive.setIntakeFileTrashed(file.id,true); }
          if (!(await this.drive.getIntakeFileMetadata(file.id)).trashed) throw Error('RESET_DRIVE_TRASH_UNCONFIRMED');
        }
      }
      const removed: Record<string,number> = {};
      await this.store.db.transaction(async manager => {
        const [current] = await this.store.query("SELECT id FROM email_pipeline_runs WHERE id=? AND owner=? AND state='RESETTING' AND lease_token=? AND lease_expires_at>UTC_TIMESTAMP(3) FOR UPDATE", [id, owner, token], manager);
        if (!current) throw new ConflictException('RESET_LEASE_LOST');
        const final = await this.graph(run, manager); assertResetGraph(final, automaticRemovalClaims);
        for (const key of ['imports','jobs','extracted','protected'] as const) if (JSON.stringify(final[key].map(r=>String(r.id)).sort())!==JSON.stringify(initial[key].map(r=>String(r.id)).sort())) throw new ConflictException('RESET_INVENTORY_CHANGED');
        const remove = async (key:string,sql:string,params:any[])=>{removed[key]=(await this.store.query(sql,params,manager)).affectedRows;};
        const protectedToRemove = final.protected.filter(row => !preserveProtected.has(String(row.id)));
        if (protectedToRemove.length) await remove('protected','DELETE FROM protected_documents WHERE id IN (?) AND firebase_id=?',[protectedToRemove.map(r=>r.id),owner]);
        if (final.jobs.length) await remove('jobs',"DELETE FROM document_processing_jobs WHERE id IN (?) AND owner=? AND JSON_UNQUOTE(JSON_EXTRACT(context_json,'$.pipelineRunId'))=?",[final.jobs.map(r=>r.id),owner,id]);
        if (final.extracted.length) await remove('extracted','DELETE FROM extracted_document WHERE id IN (?)',[final.extracted.map(r=>r.id)]);
        await remove('items','DELETE FROM email_import_items WHERE run_id=?',[id]);
        await remove('imports','DELETE FROM imported_documents WHERE email_run_id=? AND firebase_id=?' + importExclusion,importScope);
        await remove('artifacts','DELETE FROM email_pipeline_artifacts WHERE run_id=?',[id]);
        await this.record(id,'RESET_FINISHED',{removed,trashDrive:body.trashDrive===true,driveFileCount,drivePreserved:preserveImports.length},manager);
        await this.store.query("UPDATE email_import_runs SET summary_json=JSON_OBJECT('testDataReset',TRUE),page_token=NULL,page_history_json=NULL,pull_finished_at=COALESCE(pull_finished_at,UTC_TIMESTAMP(3)),processing_finished_at=COALESCE(processing_finished_at,UTC_TIMESTAMP(3)) WHERE id=? AND firebase_id=?",[id,owner],manager);
        await this.store.query("UPDATE email_pipeline_runs SET state='RESET',lease_token=NULL,lease_expires_at=NULL,`cursor`=NULL WHERE id=? AND owner=? AND lease_token=?",[id,owner,token],manager);
      });
      EmailMessageCache.clearRun(id);
      return { id, removed, reportPreserved:true, drivePreserved:preserveImports.length, driveTrashed:body.trashDrive ? driveFileCount : 0, driveLeftForManualCleanup:body.trashDrive ? 0 : driveFileCount };
    } catch (error) {
      const restorationFailed: string[]=[];
      for (const fileId of restore) { try { await this.drive.setIntakeFileTrashed(fileId,false); } catch { restorationFailed.push(fileId); } }
      await this.record(id,'RESET_FAILED',{...safePipelineError(error),restorationFailed});
      await this.store.query("UPDATE email_pipeline_runs SET state='RESET_FAILED',lease_token=NULL,lease_expires_at=NULL WHERE id=? AND owner=? AND lease_token=?",[id,owner,token]);
      throw new ConflictException({message:restorationFailed.length?'RESET_DRIVE_RESTORE_REQUIRES_REVIEW':'RESET_FAILED',...safePipelineError(error)});
    } finally { clearInterval(timer); if (heartbeat) await heartbeat; }
  }
}
