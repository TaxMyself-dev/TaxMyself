import { NO_ERRORS_SCHEMA } from '@angular/core';
import { GenericService } from 'src/app/services/generic.service';
import { AuthService } from 'src/app/services/auth.service';
import { AdvanceIncomeTaxReportService } from './advance-income-tax-report.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AdvanceIncomeTaxReportPage } from './advance-income-tax-report.page';

describe('AdvanceIncomeTaxReportPage', () => {
  let component: AdvanceIncomeTaxReportPage;
  let fixture: ComponentFixture<AdvanceIncomeTaxReportPage>;
  let hydrated: boolean;

  afterEach(() => {
    if (!hydrated) document.documentElement.classList.remove('hydrated');
  });

  beforeEach(() => {
    hydrated = document.documentElement.classList.contains('hydrated');
    document.documentElement.classList.add('hydrated');
    TestBed.configureTestingModule({
      declarations: [AdvanceIncomeTaxReportPage],
      providers: [
        {
          provide: GenericService,
          useValue: {
            businesses: () => [],
            businessSelectItems: [],
            getDefaultMonthValue: () => 1,
            getDefaultPeriodConfig: (config: unknown) => config,
          },
        },
        { provide: AuthService, useValue: { getUserDataFromLocalStorage: () => null } },
        { provide: AdvanceIncomeTaxReportService, useValue: {} },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    });
    fixture = TestBed.createComponent(AdvanceIncomeTaxReportPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('keeps the final payment row reachable in a short viewport', () => {
    const host = fixture.nativeElement as HTMLElement;
    host.style.cssText = 'width:360px;height:240px;min-height:0;direction:rtl';
    component.reportData.set({
      businessType: 'LICENSED', vatableTurnover: 0, nonVatableTurnover: 0,
      vatOnTurnover: 0, totalIncome: 0, advanceTaxPercent: 0, totalAdvanceTax: 0,
      taxWithholdingAtSource: 0, totalToPay: 0,
    });
    fixture.detectChanges();
    const last = host.querySelector('.output-report:last-child')!;
    expect(last.textContent).toContain('לתשלום');
    expect(host.clientHeight).toBe(240);
    expect(host.scrollHeight).toBeGreaterThan(host.clientHeight);
    host.scrollTop = host.scrollHeight;
    expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(host.getBoundingClientRect().bottom + 1);
  });
});
