import { AiChatWarmupService } from '../ai-chat/ai-chat-warmup.service';
import { AiChatService } from '../ai-chat/ai-chat.service';
import { MyAgentService } from '../my-agent/my-agent.service';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TopNavComponent } from './topNav.component';
import { MenuButtonComponent } from '../menu-button/menu-button.component';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { ButtonComponent } from '../button/button.component';
import { AccessService } from '../../services/access.service';
import { AccessHandlerService } from '../../services/access-handler.service';
import { SettingsMenuService } from '../../services/settings-menu.service';
import { RuntimeContextService } from '../../services/pwa/runtime-context.service';
import { AppRefreshService } from '../../services/pwa/app-refresh.service';

describe('settings navigation entry', () => {
  const installed=signal(false),refreshing=signal(false);
  const isMobile = signal(false);
  const isOpen = signal(false);
  let refresh: jasmine.Spy;
  const aiOwner = signal<string | null>(null);
  const openAi = jasmine.createSpy('open AI');
  beforeEach(() => {
    isMobile.set(false);
    aiOwner.set(null);
    openAi.calls.reset();
    isOpen.set(false);
    installed.set(false);refreshing.set(false);refresh=jasmine.createSpy().and.returnValue(Promise.resolve());
    TestBed.configureTestingModule({imports:[TopNavComponent,NoopAnimationsModule],providers:[provideRouter([]),{provide:MyAgentService,useValue:{context:()=>null,onboardingContext:()=>null,unread:signal(0)}},
      {provide:AiChatWarmupService,useValue:{prepare:()=>{}}},
      {provide:SettingsMenuService,useValue:{isMobile,isOpen}},
      {provide:AiChatService,useValue:{owner:aiOwner,isOpen:()=>false,open:openAi}},
      {provide:AccessService,useValue:{getFeatureState:()=>({visible:false})}},
      {provide:AccessHandlerService,useValue:{}},
      {provide:RuntimeContextService,useValue:{isInstalledPwa:installed}},
      {provide:AppRefreshService,useValue:{isRefreshing:refreshing,refreshSharedState:refresh}},
    ]});
  });
  for (const admin of [false, true]) {
    it(`opens canonical settings directly without a menu for ${admin ? 'admin' : 'customer'}`, () => {
      const f=TestBed.createComponent(TopNavComponent);f.componentRef.setInput('isAdmin',admin);f.detectChanges();
      const navigate=spyOn(TestBed.inject(Router),'navigate').and.resolveTo(true);
      const allButtons=f.debugElement.queryAll(By.directive(ButtonComponent));
      expect(allButtons.some(button=>button.componentInstance.icon()==='pi pi-whatsapp')).toBeTrue();
      const buttons=allButtons.filter(button=>button.componentInstance.icon()==='pi pi-cog');
      expect(buttons.length).toBe(1);
      expect(buttons[0].componentInstance.buttonColor()).toBe(ButtonColor.TRANSPARET);
      expect(buttons[0].componentInstance.buttonSize()).toBe(ButtonSize.ICON);
      expect(buttons[0].componentInstance.variant()).toBe('text');
      buttons[0].query(By.css('button')).nativeElement.click();
      expect(isOpen()).toBeFalse();
      expect(navigate).toHaveBeenCalledOnceWith(['/settings']);
      expect(f.debugElement.query(By.directive(MenuButtonComponent))).toBeNull();
      expect(f.nativeElement.textContent).not.toContain('הגדרות ישנות');
      expect(f.nativeElement.querySelector('[aria-haspopup="menu"]')).toBeNull();
      f.destroy();
    });
  }
  for (const alreadyInSettings of [false, true]) {
    it(`opens the mobile sheet from the gear (already in settings: ${alreadyInSettings})`, async () => {
      isMobile.set(true);
      const fixture = TestBed.createComponent(TopNavComponent);
      fixture.detectChanges();
      const router = TestBed.inject(Router);
      spyOn(router, 'isActive').and.returnValue(alreadyInSettings);
      const navigate = spyOn(router, 'navigate').and.resolveTo(true);
      const gear = fixture.debugElement.queryAll(By.directive(ButtonComponent))
        .find(button => button.componentInstance.icon() === 'pi pi-cog')!;
      gear.query(By.css('button')).nativeElement.click();
      await Promise.resolve();
      expect(isOpen()).toBeTrue();
      expect(navigate.calls.count()).toBe(alreadyInSettings ? 0 : 1);
    });
  }

  it('keeps document creation off the mobile header and closes the drawer after choosing a route', fakeAsync(() => {
    isMobile.set(true);
    spyOn(TestBed.inject(AccessService), 'getFeatureState').and.returnValue({ visible: true } as any);
    const fixture = TestBed.createComponent(TopNavComponent);
    fixture.componentRef.setInput('menuItems', [{ label: 'תזרים', routerLink: '/transactions' }]);
    fixture.detectChanges();
    const header = fixture.nativeElement.querySelector('.mobile-top-nav') as HTMLElement;
    expect(header.textContent).not.toContain('הפקת מסמך');
    (header.querySelector('button[aria-label="פתיחת תפריט"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    const drawer = document.body.querySelector('.mobile-navigation-drawer') as HTMLElement;
    expect(drawer.textContent).toContain('הפקת מסמך');
    expect(drawer.querySelector('button[aria-label="סגירת תפריט"]')).not.toBeNull();
    const link = drawer.querySelector('a[href="/transactions"]') as HTMLAnchorElement;
    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    link.click();
    expect(fixture.componentInstance.mobileNavigationOpen()).toBeFalse();
    fixture.destroy();
    tick();
  }));

  it('opens the AI assistant from the mobile header instead of the navigation drawer', fakeAsync(() => {
    isMobile.set(true);
    aiOwner.set('owner');
    const fixture = TestBed.createComponent(TopNavComponent);
    fixture.detectChanges();
    const header = fixture.nativeElement.querySelector('.mobile-top-nav') as HTMLElement;
    const trigger = header.querySelector('.ai-chat-trigger button') as HTMLButtonElement;
    trigger.click();
    expect(openAi).toHaveBeenCalledTimes(1);
    fixture.componentInstance.mobileNavigationOpen.set(true);
    fixture.detectChanges(); tick(); fixture.detectChanges();
    const drawer = document.body.querySelector('.mobile-navigation-drawer')!;
    expect(drawer.textContent).not.toContain('עוזר ה-AI');
    fixture.destroy(); tick();
  }));

  it('retains the document button in the desktop header for an eligible user', () => {
    spyOn(TestBed.inject(AccessService), 'getFeatureState').and.returnValue({ visible: true } as any);
    const fixture = TestBed.createComponent(TopNavComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.p-menubar').textContent).toContain('הפקת מסמך');
    expect(fixture.nativeElement.querySelector('.mobile-top-nav')).toBeNull();
  });

  for (const admin of [false,true]) it(`retains installed-PWA refresh for admin=${admin}`, () => {
    installed.set(true);const f=TestBed.createComponent(TopNavComponent);f.componentRef.setInput('isAdmin',admin);f.detectChanges();
    const button=f.debugElement.queryAll(By.directive(ButtonComponent)).find(x=>x.componentInstance.icon()==='pi pi-refresh')!;
    button.query(By.css('button')).nativeElement.click();expect(refresh).toHaveBeenCalledTimes(1);
    refreshing.set(true);f.detectChanges();expect(button.query(By.css('button')).nativeElement.disabled).toBeTrue();f.destroy();
  });
});
