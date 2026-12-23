import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";
import { MessageService } from "primeng/api";
import { GmailSyncStateService } from "./gmail-sync-state.service";
import { IntegrationsService } from "./integrations.service";
describe("durable Gmail progress without an extra review screen", () => {
  let service: GmailSyncStateService, status: any;
  beforeEach(() => {
    status = {
      accounts: [],
      runs: [],
      minFromDate: "2025-01-01",
      maxToDate: "2026-11-19",
    };
    TestBed.configureTestingModule({
      providers: [
        {
          provide: IntegrationsService,
          useValue: { getGmailSyncStatus: () => of(status) },
        },
        { provide: MessageService, useValue: { add: () => {} } },
      ],
    });
    service = TestBed.inject(GmailSyncStateService);
  });
  afterEach(() => {
    status.runs = [];
    service.refresh();
  });
  it('flags unchanged observations only after five minutes and clears on progress', () => {
    const now = spyOn(Date, 'now').and.returnValue(100000);
    status.accounts = [{id:17, lastSyncStatus:'SUCCESS'}];
    status.runs = [{id:'old',integrationId:17,pull_state:'COMPLETE',processing_state:'RUNNING',documents:{READY:2}}];
    service.refresh();
    expect(service.delayed().has(17)).toBeFalse();
    now.and.returnValue(400000);
    service.refresh();
    expect(service.delayed().has(17)).toBeTrue();
    status.runs[0].documents.READY = 1;
    service.refresh();
    expect(service.delayed().has(17)).toBeFalse();
  });
  it("continues polling processing after the mailbox pull completes", () => {
    status.runs = [{ pull_state: "COMPLETE", processing_state: "RUNNING" }];
    service.refresh();
    expect(service.isAnyRunning()).toBeTrue();
  });
  it("stops when remaining documents are simply awaiting normal approval", () => {
    status.runs = [
      {
        pull_state: "COMPLETE",
        processing_state: "COMPLETE",
        documents: { AWAITING_APPROVAL: 20 },
      },
    ];
    service.refresh();
    expect(service.isAnyRunning()).toBeFalse();
  });
  it("keeps pull retries distinct from completed processing", () => {
    status.runs = [{ pull_state: "RETRY", processing_state: "WAITING" }];
    service.refresh();
    expect(service.isAnyRunning()).toBeTrue();
    expect(service.status()?.runs?.[0].pull_state).toBe("RETRY");
  });
});

describe('Gmail completion follows processing', () => {
  it('does not announce completion when the pull finishes before processing', () => {
    let status: any = {accounts:[{id:17,lastSyncStatus:'RUNNING'}],runs:[{id:'run',integrationId:17,pull_state:'RUNNING',processing_state:'WAITING'}]};
    const add = jasmine.createSpy();
    TestBed.configureTestingModule({providers:[{provide:IntegrationsService,useValue:{getGmailSyncStatus:()=>of(status)}},{provide:MessageService,useValue:{add}}]});
    const service=TestBed.inject(GmailSyncStateService);
    service.refresh();
    status={accounts:[{id:17,lastSyncStatus:'SUCCESS'}],runs:[{id:'run',integrationId:17,pull_state:'COMPLETE',processing_state:'RUNNING'}]};
    service.refresh();expect(add).not.toHaveBeenCalled();expect(service.isAnyRunning()).toBeTrue();
    status={accounts:status.accounts,runs:[{id:'run',integrationId:17,pull_state:'COMPLETE',processing_state:'COMPLETE'}]};
    service.refresh();expect(add).toHaveBeenCalledTimes(1);expect(service.isAnyRunning()).toBeFalse();
    service.refresh();expect(add).toHaveBeenCalledTimes(1);
  });
});

describe('partial scan notification',()=>{
 it('warns about retained items rather than announcing import failure',()=>{
  let status:any={accounts:[{id:17,lastSyncStatus:'RUNNING'}],runs:[{integrationId:17,pull_state:'RUNNING',processing_state:'RUNNING'}]};
  const add=jasmine.createSpy();
  TestBed.configureTestingModule({providers:[{provide:IntegrationsService,useValue:{getGmailSyncStatus:()=>of(status)}},{provide:MessageService,useValue:{add}}]});
  const service=TestBed.inject(GmailSyncStateService);service.refresh();
  status={accounts:[{id:17,accountEmail:'inbox@example.com',lastSyncStatus:'ERROR',lastSyncError:null}],runs:[{integrationId:17,scan_state:'DONE',pull_state:'PARTIAL',processing_state:'ATTENTION',error_code:null}]};
  service.refresh();
  expect(add).toHaveBeenCalledWith(jasmine.objectContaining({severity:'warn',summary:'הסריקה הסתיימה עם פריטים לטיפול'}));
  expect(add.calls.mostRecent().args[0].detail).toContain('inbox@example.com');
  expect(add.calls.mostRecent().args[0].detail).toContain('סריקת המיילים הסתיימה');
  service.refresh();expect(add).toHaveBeenCalledTimes(1);
 });
});
