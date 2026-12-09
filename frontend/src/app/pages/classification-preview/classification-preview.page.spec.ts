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
  profileSnapshotId: "f".repeat(64),
  profile: [
    { id: "profile:activity", text: "עריכה לשונית" },
    { id: "profile:workplace", text: "מהבית" },
  ],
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
const mapResult = (fingerprint = "f".repeat(64)) => ({
  profileSnapshotId: fingerprint,
  readOnly: true as const,
  modelCalled: true,
  map: {
    summary: "עריכה והגהה של מסמכים",
    offerings: [
      {
        id: "s1",
        label: "עריכת מסמכים ללקוחות",
        basis: "stated" as const,
        explanation: "שירות שנמסר",
        evidence: [{ sourceId: "profile:activity", quote: "עריכה לשונית" }],
      },
    ],
    operatingContext: [
      {
        id: "c1",
        kind: "workplace",
        label: "עבודה מהבית",
        explanation: "סביבת העבודה",
        evidence: [{ sourceId: "profile:workplace", quote: "מהבית" }],
      },
    ],
    activities: [
      {
        id: "a1",
        label: "עריכת מסמכים",
        offeringIds: ["s1"],
        basis: "stated" as const,
        explanation: "פעילות שנמסרה בפרופיל",
        evidence: [{ sourceId: "profile:activity", quote: "עריכה לשונית" }],
      },
    ],
    resources: [
      {
        label: "ציוד משרדי",
        explanation: "עשוי לתמוך בעבודה עם מסמכים",
        activityIds: ["a1"],
        contextIds: ["c1"],
        conditions: ["בעבודה עם מסמכים מודפסים"],
      },
    ],
    unknowns: [
      {
        question: "מהם סוגי המסמכים שנערכים?",
        importance: "refinement" as const,
        limits: "כדי לדייק את אופי העבודה בהמשך",
        sourceIds: ["profile:activity"],
      },
    ],
  },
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
            onboardingContext: () => owner(),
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
  it("builds the map only on explicit click and renders activities, possible resources and gaps", async () => {
    await load();
    http.expectNone((r) => r.method === "POST");
    const button = Array.from(
      fixture.nativeElement.querySelectorAll(
        "button"
      ) as NodeListOf<HTMLButtonElement>
    ).find((b) => b.textContent?.includes("בניית מפת הפעילות"))!;
    expect(button).toBeDefined();
    button.click();
    const request = http.expectOne((r) => r.url.endsWith("/activity-map"));
    expect(request.request.body).toEqual({
      businessNumber: "999410012",
      profileSnapshotId: "f".repeat(64),
    });
    expect(page.mapBusy()).toBeTrue();
    request.flush(mapResult());
    await fixture.whenStable();
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain("פעולות העבודה");
    expect(text).toContain("מה העסק מספק");
    expect(text).toContain("הקשר תפעולי שנמסר");
    expect(text).toContain("דיוק אפשרי בהמשך");
    expect(
      fixture.nativeElement.querySelector(".map-activities").textContent
    ).not.toContain("עבודה מהבית");
    expect(text).toContain("נמסר בפרופיל");
    expect(text).toContain("ציוד משרדי");
    expect(text).toContain("מהם סוגי המסמכים שנערכים?");
    expect(page.results()).toEqual({});
    expect(page.mapBusy()).toBeFalse();
  });
  it("displays the server map used for classification and clears old proposals on an explicit map rebuild", async () => {
    await load();
    const pending = page.run(page.data()!.rows[0]);
    http
      .expectOne((q) => q.method === "POST")
      .flush({
        ...answer(),
        activityMap: mapResult().map,
        profileSnapshotId: mapResult().profileSnapshotId,
      });
    await pending;
    expect(page.activityMap()?.map.summary).toBe(mapResult().map.summary);
    expect(page.results()[7]).toBeDefined();
    const rebuild = page.buildMap();
    http.expectOne((q) => q.url.endsWith("/activity-map")).flush(mapResult());
    await rebuild;
    expect(page.results()[7]).toBeUndefined();
  });
  it("rejects a classification response containing a map for a different profile", async () => {
    await load();
    const pending = page.run(page.data()!.rows[0]);
    http
      .expectOne((q) => q.method === "POST")
      .flush({
        ...answer(),
        activityMap: mapResult().map,
        profileSnapshotId: "b".repeat(64),
      });
    await pending;
    expect(page.results()[7]).toBeUndefined();
    expect(page.activityMap()).toBeNull();
  });
  it("renders supplier/resource/action and account influence from the exact map used for that row", async () => {
    await load();
    const pending = page.run(page.data()!.rows[0]);
    const result = {
      ...answer(),
      activityMap: mapResult().map,
      profileSnapshotId: mapResult().profileSnapshotId,
    };
    Object.assign(result.decision, {
      connection: {
        supplierKind: "ציוד משרדי",
        supplierKnowledge: "inferred",
        resourceLinks: [
          {
            resource: "ציוד משרדי",
            mapResourceIndex: 0,
            activityIds: ["a1"],
            activityFit: "ordinary",
            explanation: "תמיכה במסמכים",
          },
        ],
        accountInfluence: "חשבון עסקי תומך",
        decisiveInformation: "התאמה לפעילות",
      },
    });
    http.expectOne((q) => q.method === "POST").flush(result);
    await pending;
    fixture.detectChanges();
    const text = fixture.nativeElement.querySelector(
      ".purpose-connection"
    ).textContent;
    expect(text).toContain("ציוד משרדי");
    expect(text).toContain("עריכת מסמכים");
    expect(text).toContain("חשבון עסקי תומך");
    expect(text).toContain("התאמה לפעילות");
    expect(text).not.toContain("a1");
  });
  it("clears the map on refresh and requests a new profile fingerprint", async () => {
    await load();
    const pending = page.buildMap();
    http.expectOne((r) => r.url.endsWith("/activity-map")).flush(mapResult());
    await pending;
    const refresh = page.refresh();
    expect(page.activityMap()).toBeNull();
    const data = snapshot();
    data.profileSnapshotId = "b".repeat(64);
    http.expectOne((r) => r.method === "GET").flush(data);
    await refresh;
    const next = page.buildMap();
    const req = http.expectOne((r) => r.url.endsWith("/activity-map"));
    expect(req.request.body.profileSnapshotId).toBe(data.profileSnapshotId);
    req.flush(mapResult(data.profileSnapshotId));
    await next;
    expect(page.activityMap()?.profileSnapshotId).toBe(data.profileSnapshotId);
  });
  it("discards late map responses after an owner change", async () => {
    await load();
    const pending = page.buildMap(),
      old = http.expectOne((r) => r.url.endsWith("/activity-map"));
    owner.set("other-owner");
    fixture.detectChanges();
    old.flush(mapResult());
    http.expectOne((r) => r.method === "GET").flush(snapshot());
    await pending;
    await fixture.whenStable();
    expect(page.activityMap()).toBeNull();
    expect(page.mapBusy()).toBeFalse();
  });
  it("does not accept a map for a different profile or retry map failures automatically", async () => {
    await load();
    let pending = page.buildMap();
    http
      .expectOne((r) => r.url.endsWith("/activity-map"))
      .flush(mapResult("b".repeat(64)));
    await pending;
    expect(page.activityMap()).toBeNull();
    expect(page.mapError()).toContain("יש לרענן");
    pending = page.buildMap();
    http
      .expectOne((r) => r.url.endsWith("/activity-map"))
      .flush(
        { message: "לא נבנתה מפה" },
        { status: 503, statusText: "Unavailable" }
      );
    await pending;
    expect(page.activityMap()).toBeNull();
    expect(page.mapError()).toContain("לא נבנתה");
    http.expectNone((r) => r.method === "POST");
  });
  it("does not start classification or a second map while map generation is in flight", async () => {
    await load();
    const pending = page.buildMap(),
      req = http.expectOne((r) => r.url.endsWith("/activity-map"));
    await page.buildMap();
    await page.run(page.data()!.rows[0]);
    await page.runAll();
    http.expectNone((r) => r.method === "POST");
    req.flush(mapResult());
    await pending;
  });
  it("scrolls a long transaction list inside the constrained application viewport", async () => {
    const data = snapshot();
    data.rows = Array.from({ length: 20 }, (_, index) => ({
      ...row,
      id: index + 1,
    }));
    await load(data);
    const host = fixture.nativeElement as HTMLElement;
    const wasHydrated = document.documentElement.classList.contains("hydrated");
    document.documentElement.classList.add("hydrated");
    try {
      document.body.appendChild(host);
      host.style.display = "block";
      host.style.height = "320px";
      host.style.flex = "0 0 320px";
      expect(getComputedStyle(host).overflowY).toBe("auto");
      expect(host.scrollHeight).toBeGreaterThan(host.clientHeight);
      host.scrollTop = host.scrollHeight;
      expect(host.scrollTop).toBeGreaterThan(0);
    } finally {
      if (!wasHydrated) document.documentElement.classList.remove("hydrated");
    }
    http.expectNone((request) => request.method === "POST");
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
  it("uses bounded batches, skips incomes, and stops only future groups", async () => {
    const data = snapshot();
    data.rows = Array.from({ length: 57 }, (_, i) => ({ ...row, id: 7 + i }));
    data.rows.push({ ...row, id: 99, amount: 100 });
    await load(data);
    const task = page.runAll();
    const first = http.expectOne((q) => q.url.endsWith("/bulk"));
    expect(first.request.body.requests.length).toBe(54);
    expect(page.batchRows()).toEqual(
      Array.from({ length: 54 }, (_, i) => 7 + i)
    );
    expect(
      first.request.body.requests.some((r) => r.transactionId === 99)
    ).toBeFalse();
    page.stopRequested.set(true);
    first.flush({
      readOnly: true,
      results: first.request.body.requests.map((r) => ({
        transactionId: r.transactionId,
        status: 200,
        result: { ...answer(), snapshotId: r.snapshotId },
      })),
    });
    await task;
    http.expectNone((q) => q.method === "POST");
    expect(page.resultCount()).toBe(54);
    expect(page.batchRows()).toEqual([]);
    expect(page.batchRunning()).toBeFalse();
  });
  it("keeps successful workers and stops the queue after a partial failure without retrying", async () => {
    const data = snapshot();
    data.rows = Array.from({ length: 57 }, (_, i) => ({ ...row, id: 7 + i }));
    await load(data);
    const pending = page.runAll(),
      req = http.expectOne((q) => q.url.endsWith("/bulk"));
    req.flush({
      readOnly: true,
      results: req.request.body.requests.map((r, i) =>
        i
          ? {
              transactionId: r.transactionId,
              status: 200,
              result: { ...answer(), snapshotId: r.snapshotId },
            }
          : { transactionId: r.transactionId, status: 503, message: "לא הושלם" }
      ),
    });
    await pending;
    expect(page.resultCount()).toBe(53);
    expect(page.errors()[7]).toBe("לא הושלם");
    http.expectNone((q) => q.method === "POST");
  });
  it("discards a late batch after owner loss and never starts another request", async () => {
    await load();
    const pending = page.runAll(),
      req = http.expectOne((q) => q.url.endsWith("/bulk"));
    owner.set(null);
    fixture.detectChanges();
    req.flush({
      readOnly: true,
      results: req.request.body.requests.map((r) => ({
        transactionId: r.transactionId,
        status: 200,
        result: answer(),
      })),
    });
    await pending;
    expect(page.results()).toEqual({});
    expect(page.batchRows()).toEqual([]);
    http.expectNone((q) => q.method === "POST");
  });
  it("rejects unexpected batch row ids instead of displaying another row's proposal", async () => {
    await load();
    const pending = page.runAll(),
      req = http.expectOne((q) => q.url.endsWith("/bulk"));
    req.flush({
      readOnly: true,
      results: [{ transactionId: 123, status: 200, result: answer() }],
    });
    await pending;
    expect(page.resultCount()).toBe(0);
    expect(page.error()).toBeTruthy();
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
  it("renders the canonical category proposal without changing the existing row classification", async () => {
    await load();
    const pending = page.run(page.data()!.rows[0]);
    const result = answer();
    Object.assign(result.decision, {
      classification: {
        status: "selected",
        subCategoryId: 11,
        categoryId: 2,
        categoryName: "עסק",
        subCategoryName: "תוכנות",
        mappingStatus: "missing_mapping",
        reportScope: "pnl",
        reason: "תוכנה לעבודה",
        question: null,
        missingInformation: [],
      },
    });
    http.expectOne((q) => q.method === "POST").flush(result);
    await pending;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain("עסק / תוכנות");
    expect(fixture.nativeElement.textContent).toContain("חסר מיפוי חשבונאי");
    expect(page.data()!.rows[0].currentCategory).toBeNull();
  });
  it("allows a category clarification while business purpose remains known and scopes the answer to this row", async () => {
    await load();
    const pending = page.run(page.data()!.rows[0]);
    const result = answer();
    Object.assign(result.decision, {
      classification: {
        status: "clarify",
        subCategoryId: null,
        reason: "סוג הרכישה חסר",
        question: "מחשב או חלק לתיקון לקוח?",
        missingInformation: ["סוג המוצר"],
      },
    });
    http.expectOne((q) => q.method === "POST").flush(result);
    await pending;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      "מחשב או חלק לתיקון לקוח?"
    );
    expect(page.results()[7].decision.purpose).toBe("business");
    page.answers.controls["answer-7"].setValue("חלק לתיקון לקוח");
    const retry = page.run(page.data()!.rows[0]);
    const request = http.expectOne((q) => q.method === "POST");
    expect(request.request.body.answer).toBe("חלק לתיקון לקוח");
    expect(request.request.body.transactionId).toBe(7);
    request.flush(answer());
    await retry;
  });
});
