import { bankingFlowState, bankingFlowTrace } from './banking-flow-trace';
import { TransactionsController } from '../../transactions/transactions.controller';
import { FeezbackService } from '../feezback.service';

describe('banking flow diagnostic evidence', () => {
  afterEach(() => jest.useRealTimers());
  it('records only allowlisted metadata with a stable hashed owner', () => {
    const state:any={lastConsentInitiatedAt:new Date('2026-12-02T12:42:53Z'),fullRunId:'run-1',
      fullProcessStatus:'completed',fullRowsWritten:793,token:'secret-token',accountNumber:'secret-account',
      sourcesRefreshFailureReason:'sensitive raw detail'};
    const log=jest.fn();bankingFlowTrace({log},'post_consent_check','private-user',state);
    const line=log.mock.calls[0][0]; const record=JSON.parse(line.slice('[BankingFlow] '.length));
    expect(record).toMatchObject({event:'post_consent_check',runId:'run-1',rowsWritten:793,discoveryFailed:true});
    expect(record.ownerTrace).toBe(bankingFlowState('private-user').ownerTrace);
    expect(record.ownerTrace).not.toBe(bankingFlowState('other-user').ownerTrace);
    for(const secret of ['private-user','secret-token','secret-account','sensitive raw detail'])expect(line).not.toContain(secret);
    expect(Number.isFinite(Date.parse(record.at))).toBe(true);
  });
  it.each([
    ['pending:discovery_older_than_consent','completed','2026-12-02T12:20:22Z','pending'],
    ['pending:sync_running','running','2026-12-02T12:43:00Z','pending'],
    ['completed:no_unprocessed_consent','completed','2026-12-02T12:43:00Z','completed'],
  ])('preserves readiness and explains %s',async(decision,process,discovered,status)=>{
    jest.useFakeTimers().setSystemTime(new Date('2026-12-02T12:44:00Z'));
    const state:any={lastConsentInitiatedAt:new Date('2026-12-02T12:42:53Z'),lastSourcesRefreshAt:new Date(discovered),
      fullProcessStatus:process,fullRunId:'run-1',fullFinishedAt:new Date('2026-12-02T12:42:30Z')};
    const log=jest.fn();const controller:any=Object.create(TransactionsController.prototype);
    Object.assign(controller,{logger:{log},userSyncStateService:{getSyncState:jest.fn().mockResolvedValue(state)},
      feezbackService:{hasUnprocessedConsentFlow:FeezbackService.prototype.hasUnprocessedConsentFlow}});
    expect(await controller.postConsentSync({user:{firebaseId:'owner'}})).toEqual({status});
    const records=log.mock.calls.map(([s])=>s).filter(s=>s.startsWith('[BankingFlow]')).map(s=>JSON.parse(s.slice(14)));
    expect(records.some(r=>r.decision===decision&&r.runId==='run-1')).toBe(true);
  });
});
