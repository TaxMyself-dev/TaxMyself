import { TestBed } from "@angular/core/testing";
import { DialogService } from "primeng/dynamicdialog";
import { QuickUploadDriveDialogComponent } from "../../components/quick-upload-drive-dialog/quick-upload-drive-dialog.component";
import { SetupDocumentChannelsComponent } from "./setup-document-channels.component";

describe("SetupDocumentChannelsComponent", () => {
  let bodyStyle: string | null;
  beforeEach(() => {
    bodyStyle = document.body.getAttribute("style");
    document.body.style.setProperty("display", "block", "important");
  });
  afterEach(() => {
    if (bodyStyle === null) document.body.removeAttribute("style");
    else document.body.setAttribute("style", bodyStyle);
  });

  it("renders both upload cards and opens the existing Drive uploader for the onboarding business", () => {
    const dialog = { destroy: jasmine.createSpy("destroy") };
    const open = jasmine.createSpy("open").and.returnValue(dialog);
    TestBed.configureTestingModule({ imports: [SetupDocumentChannelsComponent] });
    TestBed.overrideComponent(SetupDocumentChannelsComponent, {
      set: { providers: [{ provide: DialogService, useValue: { open } }] },
    });
    const fixture = TestBed.createComponent(SetupDocumentChannelsComponent);
    fixture.componentRef.setInput("businessNumber", "12345");
    fixture.componentRef.setInput("businessName", "עסק לבדיקה");
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    const layout = root.querySelector<HTMLElement>(".channels")!;
    expect(getComputedStyle(layout).direction).toBe("rtl");
    expect(root.textContent).toContain("אפשר להעלות מסמכים גם אחרי סיום ההגדרה");

    const whatsapp = root.querySelector<HTMLAnchorElement>("a.channel")!;
    expect(whatsapp.href).toBe("https://wa.me/972553081341");
    expect(whatsapp.target).toBe("_blank");
    expect(whatsapp.textContent).toContain("055-308-1341");
    const drive = root.querySelector<HTMLButtonElement>("button.channel")!;
    expect(drive.textContent).toContain("העלאה ישירה ל־Drive");
    const whatsappBounds = whatsapp.getBoundingClientRect();
    const driveBounds = drive.getBoundingClientRect();
    expect(whatsappBounds.width).toBeGreaterThan(0);
    expect(driveBounds.width).toBeGreaterThan(0);
    if (window.matchMedia("(max-width: 520px)").matches) {
      expect(driveBounds.top).toBeGreaterThanOrEqual(whatsappBounds.bottom);
    } else {
      expect(whatsappBounds.top).toBeCloseTo(driveBounds.top, 0);
      expect(whatsappBounds.left).toBeGreaterThan(driveBounds.right);
    }
    drive.click();
    expect(open).toHaveBeenCalledOnceWith(QuickUploadDriveDialogComponent, jasmine.objectContaining({
      data: { businessNumber: "12345", businessName: "עסק לבדיקה" },
      modal: true,
    }));
    fixture.destroy();
    expect(dialog.destroy).toHaveBeenCalledTimes(1);
  });
});
