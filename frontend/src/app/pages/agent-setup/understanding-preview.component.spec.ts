import { provideRouter } from "@angular/router";
import { TestBed } from "@angular/core/testing";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import {
  UnderstandingPreviewComponent,
  UnderstandingPreview,
} from "./understanding-preview.component";
const data = (): UnderstandingPreview => ({
  status: "clarification_needed",
  summary: "מעצבת גרפית; סוג הלקוחות דורש בירור.",
  facts: [
    {
      id: "home",
      dimension: "workplace",
      value: "עובדת מהבית",
      state: "supported",
    },
    {
      id: "business",
      dimension: "customers",
      value: "עסקים בלבד",
      state: "disputed",
    },
    {
      id: "private",
      dimension: "customers",
      value: "פרטיים בלבד",
      state: "disputed",
    },
  ],
  issues: [
    { id: "c", kind: "contradiction", factIds: ["business", "private"] },
  ],
  question: { text: "עסקים, פרטיים או שניהם?", issueIds: ["c"] },
});
describe("business understanding presentation", () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      imports: [UnderstandingPreviewComponent],
      providers: [provideNoopAnimations(), provideRouter([])],
    })
  );
  it("shows exact pending text separately and clears it on a fresh preview", () => {
    const f = TestBed.createComponent(UnderstandingPreviewComponent);
    const notes = ["אני גר בירושלים ויש לי שני ילדים", "<b>שורה</b>\nועוד שורה"];
    f.componentRef.setInput("profile", data());
    f.componentRef.setInput("pendingNotes", notes);
    f.detectChanges();
    const box = f.nativeElement.querySelector(".summary + .pending-notes");
    expect(box.textContent).toContain("מידע נוסף שיישמר בזיכרון לאחר האישור");
    expect(Array.from(box.querySelectorAll("p"), (el: HTMLElement) => el.textContent)).toEqual(notes);
    expect(box.querySelector("b")).toBeNull();
    f.componentRef.setInput("pendingNotes", []);
    f.detectChanges();
    expect(f.nativeElement.querySelector(".pending-notes")).toBeNull();
  });
  it("shows webinar suppliers, vehicle use and relevant expense examples before expanding the details", () => {
    const f = TestBed.createComponent(UnderstandingPreviewComponent);
    const facts = [['activity','אדריכלות'], ['workplace','מהבית וגם ממשרד'],
      ['vehicle','יש רכב; שימוש עיקרי: עסקי ופרטי'], ['materials','מוצרים וחומרי גלם: ציוד שרטוט'],
      ['employees','אין עובדים נוספים'], ['subcontractors','עבודה עם פרילנסרים או ספקי משנה']]
      .map(([id,value])=>({id,value,dimension:id === 'activity' ? id : 'resources',state:'supported',evidence:[{sourceId:id}]}));
    f.componentRef.setInput('profile',{status:'ready',summary:'אדריכלות',facts,question:null,issues:[]});
    f.detectChanges();
    expect(f.nativeElement.querySelector('.examples')).toBeNull();
    f.componentRef.setInput('webinar',true);
    f.detectChanges();
    const cards = f.nativeElement.querySelector('.cards');
    expect(cards.querySelectorAll('dd').length).toBe(6);
    expect(cards.textContent).toContain('עסקי ופרטי');
    expect(cards.textContent).toContain('ספקי משנה');
    expect(cards.textContent).toContain('ציוד שרטוט');
    const examples = f.nativeElement.querySelector('.examples');
    expect(examples.textContent).toContain('דלק');
    expect(examples.textContent).not.toContain('שכירות');
  });

  it("greets the current owner safely and falls back without a placeholder", () => {
    const f = TestBed.createComponent(UnderstandingPreviewComponent);
    f.componentRef.setInput("profile", {...data(), status: "ready", question: null, issues: []});
    f.componentRef.setInput("ownerName", " אלעזר ");
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector(".greeting")!.textContent).toBe("אלעזר, ");
    expect(el.querySelector(".summary")!.textContent).toContain(data().summary);
    const bodyStyle = document.body.getAttribute("style");
    document.body.style.setProperty("display", "block", "important");
    for (const width of [320, 700]) {
      el.style.display = "block";
      el.style.width = `${width}px`;
      f.detectChanges();
      const summary = el.querySelector(".summary") as HTMLElement;
      expect(summary.getBoundingClientRect().width).toBeGreaterThan(0);
      const cards = el.querySelector(".cards") as HTMLElement;
      expect(cards.scrollWidth).toBeLessThanOrEqual(cards.clientWidth + 1);
      expect(summary.scrollWidth).toBeLessThanOrEqual(summary.clientWidth + 1);
    }
    if (bodyStyle === null) document.body.removeAttribute("style");
    else document.body.setAttribute("style", bodyStyle);
    f.componentRef.setInput("ownerName", "<b>שם אחר</b>");
    f.detectChanges();
    expect(el.querySelector(".greeting")!.textContent).toBe("<b>שם אחר</b>, ");
    expect(el.querySelector(".greeting b")).toBeNull();
    f.componentRef.setInput("ownerName", "   ");
    f.detectChanges();
    expect(el.querySelector(".greeting")).toBeNull();
    f.componentRef.setInput("profile", null);
    f.detectChanges();
    expect(el.querySelector(".greeting")).toBeNull();
  });
  it("shows the story before the three recognized facts and links a vehicle fact by its source", () => {
    const f = TestBed.createComponent(UnderstandingPreviewComponent);
    f.componentRef.setInput("profile", {
      ...data(), status: "ready", question: null, issues: [],
      facts: [
        { id: "work", dimension: "activity", value: "פיתוח תוכנה", state: "supported" },
        data().facts[0],
        { id: "car", dimension: "resources", value: "בעיקר לעסק", state: "supported", evidence: [{ sourceId: "vehicle" }] },
      ],
    });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector(".summary")?.nextElementSibling).toBe(el.querySelector(".cards"));
    expect(Array.from(el.querySelectorAll(".cards dd")).map(card => card.textContent)).toEqual([
      "פיתוח תוכנה", "עובדת מהבית", "בעיקר לעסק",
    ]);
    f.componentRef.setInput("busy", true);
    f.detectChanges();
    expect(el.querySelector("p-progressSpinner")).not.toBeNull();
    expect(el.querySelector(".actions")).toBeNull();
  });
  it("separates disputed facts and renders one question", () => {
    const f = TestBed.createComponent(UnderstandingPreviewComponent);
    f.componentInstance.profile = data();
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(
      el.querySelector('[aria-label="פרטים נתמכים"]')!.textContent
    ).toContain("עובדת מהבית");
    expect(
      el.querySelector('[aria-label="פרטים נתמכים"]')!.textContent
    ).not.toContain("עסקים בלבד");
    expect(
      el.querySelector('[aria-label="גרסאות במחלוקת"]')!.textContent
    ).toContain("עסקים בלבד");
    expect(el.querySelectorAll("textarea").length).toBe(1);
    expect(el.querySelector(".needs-clarification")?.textContent).toContain("דרושה הבהרה");
    expect(el.querySelector("label")?.textContent).toBe("עסקים, פרטיים או שניהם?");
    expect(el.querySelector(".cards")?.textContent).toContain("עובדת מהבית");
    expect(el.querySelector(".cards")?.textContent).not.toContain("עסקים בלבד");
  });
  it("hides linked contested facts even if marked supported", () => {
    const f = TestBed.createComponent(UnderstandingPreviewComponent),
      p = data();
    p.facts[1].state = "supported";
    f.componentInstance.profile = p;
    f.detectChanges();
    expect(f.componentInstance.supported().map((x) => x.id)).toEqual(["home"]);
  });
  it("emits an explicit trimmed answer only", () => {
    const c = TestBed.createComponent(
      UnderstandingPreviewComponent
    ).componentInstance;
    c.profile = data();
    const sent = spyOn(c.answer, "emit");
    c.reply.setValue(" שניהם ");
    c.submit();
    expect(sent).toHaveBeenCalledOnceWith("שניהם");
    expect(c.reply.value).toBe(" שניהם ");
  });
  it("stops questions and submissions when unresolved", () => {
    const f = TestBed.createComponent(UnderstandingPreviewComponent),
      c = f.componentInstance;
    c.profile = { ...data(), status: "unresolved", question: null };
    c.reply.setValue("תשובה");
    const sent = spyOn(c.answer, "emit");
    c.submit();
    f.detectChanges();
    expect(sent).not.toHaveBeenCalled();
    expect(f.nativeElement.querySelector("textarea")).toBeNull();
    expect(f.nativeElement.textContent).toContain("עדיין צריך לברר");
  });
  it("clears a reply draft when the displayed profile is reset", () => {
    const f = TestBed.createComponent(UnderstandingPreviewComponent);
    f.componentRef.setInput("profile", data());
    f.detectChanges();
    f.componentInstance.reply.setValue("תשובה קודמת");
    f.componentRef.setInput("profile", null);
    f.detectChanges();
    expect(f.componentInstance.reply.value).toBe("");
    expect(f.nativeElement.querySelector("textarea")).toBeNull();
  });
  it("retains known material details alongside a vehicle dispute", () => {
    const f = TestBed.createComponent(UnderstandingPreviewComponent),
      p = data();
    p.facts = [
      {
        id: "materials",
        dimension: "resources",
        value: "רוכשת חימר ואריזות",
        state: "supported",
      },
      {
        id: "car-yes",
        dimension: "resources",
        value: "יש רכב",
        state: "disputed",
      },
      {
        id: "car-no",
        dimension: "resources",
        value: "אין רכב",
        state: "disputed",
      },
    ];
    p.issues[0].factIds = ["car-yes", "car-no"];
    f.componentInstance.profile = p;
    f.detectChanges();
    expect(f.componentInstance.supported().map((x) => x.id)).toEqual([
      "materials",
    ]);
    expect(
      f.nativeElement.querySelector('[aria-label="פרטים נתמכים"]').textContent
    ).toContain("חימר");
  });
  it('cancels correction locally without deferring or altering the approved story', () => {
    const f=TestBed.createComponent(UnderstandingPreviewComponent),c=f.componentInstance;
    const p={...data(),status:'ready' as const,question:null,issues:[]};
    c.profile=p;c.reviewMode=true;c.correcting=true;c.reply.setValue('draft');
    const deferred=spyOn(c.defer,'emit'),answer=spyOn(c.answer,'emit');f.detectChanges();
    expect(f.nativeElement.textContent).toContain('ביטול');c.cancelCorrection();f.detectChanges();
    expect(c.correcting).toBeFalse();expect(c.profile).toBe(p);expect(c.reply.value).toBe('');expect(deferred).not.toHaveBeenCalled();expect(answer).not.toHaveBeenCalled();expect(f.nativeElement.textContent).toContain('הכול נכון, נמשיך');
  });

});
