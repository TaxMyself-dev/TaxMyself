import { TestBed } from "@angular/core/testing";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { provideRouter } from "@angular/router";
import { SetupBankConsentComponent } from "./setup-bank-consent.component";

describe("SetupBankConsentComponent", () => {
  it("requires explicit consent before continuing and lets the user cancel or close", () => {
    TestBed.configureTestingModule({
      imports: [SetupBankConsentComponent],
      providers: [provideNoopAnimations(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(SetupBankConsentComponent);
    const component = fixture.componentInstance;
    const accepted = jasmine.createSpy("accepted");
    const closed = jasmine.createSpy("closed");
    component.accepted.subscribe(accepted);
    component.closed.subscribe(closed);
    component.checkedChange.subscribe(checked => fixture.componentRef.setInput("checked", checked));
    fixture.componentRef.setInput("visible", true);
    fixture.detectChanges();

    const consent = fixture.nativeElement.querySelector(".bank-consent") as HTMLElement;
    expect(consent.querySelectorAll(".bank-consent-points li").length).toBe(3);
    const checkbox = consent.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    const [continueButton, cancelButton] = Array.from(
      consent.querySelectorAll<HTMLButtonElement>(".bank-consent-actions button"),
    );
    expect(checkbox.checked).toBeFalse();
    expect(checkbox.closest('label')?.textContent).not.toContain('הסיווג האוטומטי');
    expect(consent.querySelector('.bank-consent-points')?.textContent).toContain('לסיווג אוטומטי');
    const terms = consent.querySelector<HTMLAnchorElement>('a')!;
    expect(terms.textContent).toBe('תנאי השימוש');
    expect(terms.getAttribute('href')).toBe('/assets/legal/open-banking-terms-v1.html');
    expect(terms.target).toBe('_blank');
    expect(terms.rel).toContain('noopener');
    // Prevent browser navigation in this isolated test; link activation must
    // neither select the surrounding label's checkbox nor accept the dialog.
    terms.addEventListener('click', event => event.preventDefault());
    terms.click();
    expect(checkbox.checked).toBeFalse();
    expect(accepted).not.toHaveBeenCalled();
    expect(continueButton.disabled).toBeTrue();
    continueButton.click();
    expect(accepted).not.toHaveBeenCalled();

    checkbox.click();
    fixture.detectChanges();
    expect(continueButton.disabled).toBeFalse();
    continueButton.click();
    expect(accepted).toHaveBeenCalledTimes(1);

    cancelButton.click();
    consent.querySelector<HTMLButtonElement>(".bank-consent-close")!.click();
    expect(closed).toHaveBeenCalledTimes(2);

    fixture.componentRef.setInput("loading", true);
    fixture.detectChanges();
    expect(continueButton.disabled).toBeTrue();
    expect(continueButton.textContent).toContain("מעבירים אותך לפיזבק");
    expect(cancelButton.disabled).toBeTrue();
    continueButton.click();
    expect(accepted).toHaveBeenCalledTimes(1);
  });
});
