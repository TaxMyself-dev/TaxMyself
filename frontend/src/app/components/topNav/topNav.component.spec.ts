import { SetupReminderService } from '../../pages/agent-setup/setup-reminder.service';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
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
  const setupOwner = signal<string | null>(null);
  const openAi = jasmine.createSpy('open AI');
  let alreadyHydrated: boolean;
  beforeEach(() => {
    // The app normally sets this during Ionic startup. An isolated
    // TestBed fixture still needs a visible body for layout and focus.
    alreadyHydrated = document.documentElement.classList.contains('hydrated');
    document.documentElement.classList.add('hydrated');
  });
  afterEach(() => {
    if (!alreadyHydrated) document.documentElement.classList.remove('hydrated');
  });
  beforeEach(() => {
    isMobile.set(false);
    aiOwner.set(null);
    setupOwner.set(null);
    openAi.calls.reset();
    isOpen.set(false);
    installed.set(false);refreshing.set(false);refresh=jasmine.createSpy().and.returnValue(Promise.resolve());
    TestBed.configureTestingModule({imports:[TopNavComponent,NoopAnimationsModule],providers:[provideRouter([]),provideHttpClient(),provideHttpClientTesting(),{provide:MyAgentService,useValue:{context:()=>null,onboardingContext:()=>null,setupOwnerContext:setupOwner}},
      {provide:AiChatWarmupService,useValue:{prepare:()=>{}}},
      {provide:SettingsMenuService,useValue:{isMobile,isOpen}},
      {provide:AiChatService,useValue:{owner:aiOwner,isOpen:()=>false,open:openAi}},
      {provide:AccessService,useValue:{getFeatureState:()=>({visible:false})}},
      {provide:AccessHandlerService,useValue:{}},
      {provide:RuntimeContextService,useValue:{isInstalledPwa:installed}},
      {provide:AppRefreshService,useValue:{isRefreshing:refreshing,refreshSharedState:refresh}},
    ]});
  });
  for (const mobile of [true, false]) {
    it('labels the next theme action in ' + (mobile ? 'the drawer' : 'the header'), fakeAsync(() => {
      isMobile.set(mobile);
      const fixture = TestBed.createComponent(TopNavComponent);
      const theme = fixture.componentInstance.theme;
      const previous = theme.preference();
      spyOn(Storage.prototype, 'setItem').and.stub();
      theme.select('light');
      fixture.componentInstance.mobileNavigationOpen.set(mobile);
      fixture.detectChanges();
      tick();
      fixture.detectChanges();
      const button = document.querySelector<HTMLButtonElement>(
        (mobile ? '.mobile-navigation-list' : '.top-nav-buttons') + ' .theme-action button')!;
      const label = () => button.getAttribute('aria-label') || button.textContent;
      expect(label()).toContain('מעבר למצב כהה');
      expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      button.click();
      fixture.detectChanges();
      expect(label()).toContain('מעבר למצב בהיר');
      expect(theme.preference()).toBe('dark');
      theme.select(previous);
      fixture.destroy();
      tick();
    }));

    it('does not load the old agent inbox in ' + (mobile ? 'mobile' : 'desktop') + ' navigation', () => {
      isMobile.set(mobile);
      aiOwner.set('owner');
      const fixture = TestBed.createComponent(TopNavComponent);
      fixture.componentRef.setInput('profile', { firebaseId: 'owner' });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('app-agent-bell')).toBeNull();
      TestBed.inject(HttpTestingController).expectNone(r => r.url.includes('/notifications'));
    });
  }
  it('anchors the dashboard reminder to the AI trigger and restores focus on close', async () => {
    const router = TestBed.inject(Router);
    spyOnProperty(router, 'url').and.returnValue('/my-account');
    const mobileViewport = window.matchMedia('(max-width: 700px)').matches;
    isMobile.set(mobileViewport);
    aiOwner.set('test-owner');
    setupOwner.set('test-owner');
    const fixture = TestBed.createComponent(TopNavComponent);
    fixture.componentRef.setInput('profile', { firebaseId: 'test-owner', fName: 'פיני', lastLoginAt: 'test-reminder-login' });
    sessionStorage.removeItem('keepintax.onboarding.invitation:test-owner:test-reminder-login');
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    expect(fixture.nativeElement.querySelector('.reminder')).toBeNull();
    const reminderState = TestBed.inject(SetupReminderService);
    reminderState.owner.set('different-owner');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.reminder')).toBeNull();
    reminderState.owner.set('test-owner');
    reminderState.unfinishedOwner.set('test-owner');
    fixture.detectChanges();
    if (mobileViewport) {
      expect(fixture.nativeElement.querySelector('.reminder')).toBeNull();
      expect(fixture.componentInstance.navigationItems().some(item => item.label === 'המשך ההיכרות')).toBeTrue();
      http.verify();
      return;
    }
    const entry: HTMLElement = fixture.nativeElement.querySelector('.ai-chat-entry');
    const reminder = entry.querySelector<HTMLElement>('.reminder')!;
    const trigger = entry.querySelector<HTMLButtonElement>('.ai-chat-trigger button')!;
    const close = reminder.querySelector<HTMLButtonElement>('.reminder-close button')!;
    const continueButton = reminder.querySelector<HTMLButtonElement>('.reminder-continue button')!;
    await Promise.all(Array.from(reminder.querySelectorAll('img'), img => img.decode()));
    const closeIcon = close.querySelector<HTMLElement>('.onboarding-reminder-close-icon')!;
    const iconUrl = getComputedStyle(closeIcon).backgroundImage.match(/url\("?(.*?)"?\)/)?.[1];
    expect(iconUrl).toContain('/assets/ai-chat/onboarding-reminder-close.svg');
    const closeAsset = new Image();
    closeAsset.src = iconUrl!;
    await closeAsset.decode();
    expect(closeIcon.getBoundingClientRect().width).toBeCloseTo(17.9, 1);
    console.info('Onboarding reminder viewport:', window.innerWidth, mobileViewport ? 'mobile' : 'desktop');
    const bounds = reminder.getBoundingClientRect();
    const triggerBounds = trigger.getBoundingClientRect();
    const actionBounds = continueButton.getBoundingClientRect();
    expect(bounds.top).toBeGreaterThanOrEqual(triggerBounds.bottom);
    expect(bounds.right).toBeCloseTo(triggerBounds.right, 0);
    expect(bounds.width).toBe(531);
    const bubble = reminder.querySelector<HTMLImageElement>('.reminder-bubble')!;
    const bubbleBounds = bubble.getBoundingClientRect();
    expect(bubbleBounds.width).toBe(539);
    expect(bubbleBounds.height).toBe(137);
    expect(bubbleBounds.left - bounds.left).toBe(-4);
    expect(bubbleBounds.top - bounds.top).toBe(4);
    expect(actionBounds.width).toBe(126);
    expect(actionBounds.height).toBe(39);

    const root = document.documentElement;
    const previousTheme = root.getAttribute('data-theme');
    const background = reminder.querySelector<HTMLElement>('.reminder-background')!;
    const label = continueButton.querySelector<HTMLElement>('.p-button-label')!;
    try {
      root.setAttribute('data-theme', 'dark');
      const panel = getComputedStyle(background, '::after');
      expect(panel.backgroundColor).toBe('rgb(20, 42, 48)');
      expect(panel.clipPath).toContain('path(');
      expect(panel.width).toBe(bubbleBounds.width + 'px');
      expect(panel.height).toBe(bubbleBounds.height + 'px');
      expect(getComputedStyle(reminder.querySelector('p')!).color).toBe('rgb(237, 249, 247)');
      expect(getComputedStyle(continueButton).backgroundColor).toBe('rgb(235, 253, 113)');
      expect(getComputedStyle(label).color).toBe('rgb(27, 27, 27)');
      expect(getComputedStyle(closeIcon).maskImage).toContain('onboarding-reminder-close.svg');

      root.setAttribute('data-theme', 'light');
      expect(getComputedStyle(background, '::after').content).toBe('none');
      expect(getComputedStyle(label).color).toBe('rgb(54, 54, 54)');
      expect(getComputedStyle(closeIcon).backgroundImage).toContain('onboarding-reminder-close.svg');
    } finally {
      if (previousTheme === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', previousTheme);
    }
    close.focus();
    close.click();
    fixture.detectChanges();
    expect(entry.querySelector('.reminder')).toBeNull();
    expect(fixture.componentInstance.navigationItems().some(item => item.label === 'המשך ההיכרות')).toBeTrue();
    expect(document.activeElement).toBe(trigger);
    http.verify();
    sessionStorage.removeItem('keepintax.onboarding.invitation:test-owner:test-reminder-login');
  });

  it('puts the yellow setup link after accounting for the unfinished owner without AI', () => {
    setupOwner.set('owner');
    const fixture = TestBed.createComponent(TopNavComponent);
    fixture.nativeElement.dir = 'rtl';
    fixture.componentRef.setInput('menuItems', [
      { label: 'דף הבית', routerLink: '/my-account' },
      { label: 'הנהלת חשבונות', routerLink: '/book-keeping' },
      { label: 'פאנל ניהול', routerLink: '/admin-panel' },
    ]);
    const state = TestBed.inject(SetupReminderService);
    state.unfinishedOwner.set('different-owner');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.onboarding-resume-item')).toBeNull();

    state.unfinishedOwner.set('owner');
    fixture.detectChanges();
    const menu = fixture.nativeElement.querySelector('.p-menubar-root-list') as HTMLElement;
    const resume = menu.querySelector<HTMLAnchorElement>('.onboarding-resume-item a')!;
    const accounting = menu.querySelector<HTMLAnchorElement>('a[href="/book-keeping"]')!;
    expect(resume.getAttribute('href')).toBe('/agent/setup?from=resume-nav');
    expect(resume.textContent).toContain('המשך ההיכרות');
    expect(accounting.closest('li')?.nextElementSibling).toBe(resume.closest('li'));
    expect(fixture.nativeElement.querySelector('.top-nav-buttons .onboarding-resume-item')).toBeNull();
    expect(fixture.nativeElement.querySelector('.ai-chat-trigger')).toBeNull();
    if (!fixture.nativeElement.querySelector('.p-menubar-mobile')) {
      expect(resume.getBoundingClientRect().height).toBeGreaterThanOrEqual(40);
      expect(resume.getBoundingClientRect().right).toBeLessThan(accounting.getBoundingClientRect().left);
      expect(getComputedStyle(resume).backgroundColor).toBe('rgb(234, 255, 121)');
    }

    state.unfinishedOwner.set(null);
    fixture.detectChanges();
    expect(menu.querySelector('.onboarding-resume-item')).toBeNull();
  });

  it('provides the same resume link in the mobile navigation drawer', fakeAsync(() => {
    spyOnProperty(TestBed.inject(Router), 'url').and.returnValue('/my-account');
    isMobile.set(true);
    aiOwner.set('owner');
    setupOwner.set('owner');
    TestBed.inject(SetupReminderService).owner.set('owner');
    TestBed.inject(SetupReminderService).unfinishedOwner.set('owner');
    const fixture = TestBed.createComponent(TopNavComponent);
    fixture.componentRef.setInput('menuItems', [{ label: 'הנהלת חשבונות', routerLink: '/book-keeping' }]);
    fixture.componentRef.setInput('profile', { firebaseId: 'owner', fName: 'דנה' });
    fixture.detectChanges();
    expect(fixture.componentInstance.showOnboardingReminder()).toBeFalse();
    expect(fixture.nativeElement.querySelector('.reminder')).toBeNull();
    fixture.componentInstance.mobileNavigationOpen.set(true);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    const drawer = document.body.querySelector('.mobile-navigation-drawer') as HTMLElement;
    const link = drawer.querySelector<HTMLAnchorElement>('.setup-resume-mobile a')!;
    expect(link.getAttribute('href')).toBe('/agent/setup?from=resume-nav');
    expect(link.closest('li')?.previousElementSibling?.textContent).toContain('הנהלת חשבונות');
    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    link.click();
    expect(fixture.componentInstance.mobileNavigationOpen()).toBeFalse();
    fixture.destroy();
    tick();
  }));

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
