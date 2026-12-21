import { DocumentsService } from '../documents/documents.service';
import { savedEmailPipelineState } from './email-pipeline.policy';

describe('staged Gmail result retention (offline)',()=>{
  it.each([[false,false,'RESULT_SAVED'],[false,true,'MOVE_PROCESSED'],[true,false,'PIPELINE_RESULT_HELD'],[true,true,'PIPELINE_MOVE_HELD']])('persists result with correct finalization boundary: staged=%s cached=%s',async(staged,existing,expected)=>{
    const row:any={id:42,email_run_id:'run',email_work_state:'AI_QUEUED',content_hash:'hash',drive_file_id:'file'};
    const job:any={id:'job',owner:'owner',business:'b',purpose:'GMAIL',content_hash:'hash',drive_file_id:'file',lease_token:'token',claim_id:7,policy_version:'policy',context_json:{importId:42,...(staged?{pipelineRunId:'run'}:{})}};
    const query=jest.fn(async(sql:string,params:any[])=>{if(sql.startsWith('SELECT'))return[row];row.email_work_state=/email_work_state='([^']+)'/.exec(sql)![1];row.email_claim_id=params[0];return{affectedRows:1};});
    const host:any={analysisBusiness:async()=>({user:{},business:{}}),dataSource:{transaction:async(fn:any)=>fn({})},queueStore:()=>({get:async()=>({lease_token:'token'})}),emailStore:{query}};
    const outcome:any={invoices:[],...(existing?{technicalCode:'EXISTING_RESULT'}:{rawResponse:'returned answer'})};
    await DocumentsService.prototype.completeQueuedAnalysis.call(host,job,outcome);
    expect(row.email_work_state).toBe(expected);
    // Lost acknowledgement repeats persistence only; the same held answer is adopted.
    await DocumentsService.prototype.completeQueuedAnalysis.call(host,job,outcome);
    expect(query.mock.calls.filter(([sql])=>sql.startsWith('UPDATE'))).toHaveLength(1);
  });
  it('rejects a forged pipeline origin',()=>expect(()=>savedEmailPipelineState({pipelineRunId:'other'},'run',false)).toThrow('PIPELINE_ORIGIN_CHANGED'));
});
