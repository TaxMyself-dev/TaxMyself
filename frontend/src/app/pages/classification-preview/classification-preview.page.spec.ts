import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from "@angular/router";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { BehaviorSubject } from "rxjs";
import { signal } from "@angular/core";
import {
  ClassificationPreviewPage,
  TrialSnapshot,
} from "./classification-preview.page";
import { MyAgentService } from "../../components/my-agent/my-agent.service";
const row = {
  id: 7,
  merchant: "מנוי עריכה",
  amount: -118,
  currency: "ILS",
  date: "2026-11-03",
  accountName: "עסק",
  accountPurpose: "business",
  currentCategory: null,
  currentSubCategory: null,
  snapshotId: "a".repeat(64),
};
const snapshot = (): TrialSnapshot => ({
  businessNumber: "999410012",
  businessName: "דמו עריכה",
  profileVersion: 3,
  profile: [{ id: "profile:activity", text: "עריכה לשונית" }],
  missingProfile: [],
  rows: [{ ...row }, { ...row, id: 8, amount: 1800 }],
  readOnly: true,
});
const answer = (purpose = "business") => ({
  decision: {
    purpose,
    reason: "ההצעה מבוססת על פעילות העריכה",
    question: purpose === "clarify" ? "למי משמשת התוכנה?" : null,
    missingInformation: purpose === "clarify" ? ["ייעוד התוכנה"] : [],
    evidence: [{ sourceId: "profile:activity", quote: "עריכה לשונית" }],
  },
  snapshotId: row.snapshotId,
  readOnly: true,
  modelCalled: true,
});
describe("read-only classification experiment", () => {
  let fixture: ComponentFixture<ClassificationPreviewPage>,
    page: ClassificationPreviewPage,
    http: HttpTestingController,
    owner: ReturnType<typeof signal<string | null>>;
  let profileRefresh: ReturnType<typeof signal<number>>;
  beforeEach(() => {
    owner = signal<string | null>("owner");
    profileRefresh = signal(0);
    TestBed.configureTestingModule({
      imports: [ClassificationPreviewPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        {
          provide: MyAgentService,
          useValue: {
            context: () => {
              profileRefresh();
              return owner();
            },
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: new BehaviorSubject(convertToParamMap({})),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(ClassificationPreviewPage);
    page = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });
  afterEach(() => http.verify());
  async function load(data = snapshot()) {
    http
      .expectOne((r) => r.url.endsWith("/api/classification-preview"))
      .flush(data);
    await fixture.whenStable();
    fixture.detectChanges();
  }
  it("scrolls a long transaction list inside the constrained application viewport", async () => {
    const data = snapshot();
    data.rows = Array.from({length:20}, (_, index) => ({...row, id:index+1}));
    await load(data);
    const host = fixture.nativeElement as HTMLElement;
    const wasHydrated = document.documentElement.classList.contains('hydrated');
    document.documentElement.classList.add('hydrated');
    try {
    document.body.appendChild(host);
    host.style.display = 'block';
    host.style.height = '320px';
    host.style.flex = '0 0 320px';
    expect(getComputedStyle(host).overflowY).toBe('auto');
    expect(host.scrollHeight).toBeGreaterThan(host.clientHeight);
    host.scrollTop = host.scrollHeight;
    expect(host.scrollTop).toBeGreaterThan(0);
    } finally {
      if (!wasHydrated) document.documentElement.classList.remove('hydrated');
    }
    http.expectNone(request => request.method === 'POST');
  });

  it("loads profile and transactions but never starts a model automatically", async () => {
    await load();
    expect(fixture.nativeElement.textContent).toContain("עריכה לשונית");
    expect(fixture.nativeElement.textContent).toContain("תנועה נכנסת");
    http.expectNone((r) => r.method === "POST");
    expect(page.results()).toEqual({});
  });
  it("submits only the selected owned-row id/fingerprint, displays explanation, and never writes classification APIs", async () => {
    await load();
    const task = page.run(page.data()!.rows[0]);
    const r = http.expectOne((q) => q.method === "POST");
    expect(r.request.url).toMatch(/\/api\/classification-preview$/);
    expect(r.request.body).toEqual({
      businessNumber: "999410012",
      transactionId: 7,
      snapshotId: row.snapshotId,
    });
    r.flush(answer());
    await task;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain("עסקית — הצעה");
    expect(fixture.nativeElement.textContent).toContain(
      "ההצעה מבוססת על פעילות העריכה"
    );
  });
  it("keeps results on a billing/profile refresh when owner and business are unchanged", async () => {
    await load();
    const task = page.run(page.data()!.rows[0]);
    http.expectOne((q) => q.method === "POST").flush(answer());
    await task;
    profileRefresh.update((x) => x + 1);
    fixture.detectChanges();
    expect(page.resultCount()).toBe(1);
    http.expectNone((q) => q.method === "GET");
  });
  it("clears stale proposals if the server says profile or transaction changed", async () => {
    await load();
    let task = page.run(page.data()!.rows[0]);
    http.expectOne((q) => q.method === "POST").flush(answer());
    await task;
    task = page.run(page.data()!.rows[0]);
    http
      .expectOne((q) => q.method === "POST")
      .flush(
        { message: "הנתונים השתנו" },
        { status: 409, statusText: "Conflict" }
      );
    await task;
    expect(page.results()[7]).toBeUndefined();
    expect(page.errors()[7]).toContain("הנתונים השתנו");
  });
  it("shows a clarification and sends an editable answer for this row only", async () => {
    await load();
    let task = page.run(page.data()!.rows[0]);
    http.expectOne((q) => q.method === "POST").flush(answer("clarify"));
    await task;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain("למי משמשת התוכנה?");
    page.answers.controls["answer-7"].setValue("  רק לעריכת ספרי לקוחות  ");
    task = page.run(page.data()!.rows[0]);
    const req = http.expectOne((q) => q.method === "POST");
    expect(req.request.body.answer).toBe("רק לעריכת ספרי לקוחות");
    expect(page.answers.controls["answer-7"].disabled).toBeTrue();
    req.flush(answer());
    await task;
    expect(page.answers.controls["answer-7"].enabled).toBeTrue();
  });
  it("ignores in-flight output after owner loss and clears all user text", async () => {
    await load();
    const task = page.run(page.data()!.rows[0]),
      req = http.expectOne((q) => q.method === "POST");
    owner.set(null);
    fixture.detectChanges();
    req.flush(answer());
    await task;
    expect(page.data()).toBeNull();
    expect(page.results()).toEqual({});
    expect(Object.keys(page.answers.controls)).toEqual([]);
  });
  it("does not fabricate a proposal or retry after provider failure", async () => {
    await load();
    const task = page.run(page.data()!.rows[0]);
    http
      .expectOne((q) => q.method === "POST")
      .flush({}, { status: 503, statusText: "unavailable" });
    await task;
    expect(page.results()[7]).toBeUndefined();
    expect(page.errors()[7]).toBeTruthy();
    http.expectNone((q) => q.method === "POST");
  });
  it("runs sequentially, skips incomes, and can stop queued expenses", async () => {
    const data = snapshot();
    data.rows.push({ ...row, id: 9 });
    await load(data);
    const task = page.runAll();
    const first = http.expectOne((q) => q.method === "POST");
    page.stopRequested.set(true);
    first.flush(answer());
    await task;
    http.expectNone((q) => q.method === "POST");
    expect(page.resultCount()).toBe(1);
    expect(page.batchRunning()).toBeFalse();
  });
  it("rejects mismatched response fingerprints without showing the proposal", async () => {
    await load();
    const task = page.run(page.data()!.rows[0]);
    http
      .expectOne((q) => q.method === "POST")
      .flush({ ...answer(), snapshotId: "b".repeat(64) });
    await task;
    expect(page.results()[7]).toBeUndefined();
    expect(page.errors()[7]).toBeTruthy();
  });
});
