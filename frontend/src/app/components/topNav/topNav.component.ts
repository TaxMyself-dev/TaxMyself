import { ThemeService } from '../../services/theme.service';
import { ONBOARDING_PATH, ONBOARDING_RESUME_NAV_SOURCE } from '../../pages/agent-onboarding/onboarding-navigation';
import { MyAgentService } from '../my-agent/my-agent.service';
import { SetupReminderService } from '../../pages/agent-setup/setup-reminder.service';
import { OnboardingInvitationComponent } from '../../pages/agent-onboarding/onboarding-invitation.component';
import { AiChatService } from '../ai-chat/ai-chat.service';
import { WhatsappSupportComponent, whatsappSupportUrl } from '../whatsapp-support/whatsapp-support.component';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, computed, inject, input, signal, ViewChild } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { DrawerModule } from 'primeng/drawer';
import { AccountImageComponent } from '../account-image/account-image.component';
import { IUserData } from 'src/app/shared/interface';
import { Menubar, MenubarModule } from 'primeng/menubar';
import { ButtonModule } from 'primeng/button';
import { IMenuItem } from './topNav-interface';
import { ImageModule } from 'primeng/image';
import { ButtonComponent } from '../button/button.component';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs/operators';
import { AccessService, FeatureState } from 'src/app/services/access.service';
import { AccessHandlerService } from 'src/app/services/access-handler.service';
import { AppFeature } from 'src/app/shared/access-control';
import { RuntimeContextService } from 'src/app/services/pwa/runtime-context.service';
import { SettingsMenuService } from 'src/app/services/settings-menu.service';
import { AppRefreshService } from 'src/app/services/pwa/app-refresh.service';

@Component({
    selector: 'app-p-topNav',
    standalone: true,
    templateUrl: './topNav.component.html',
    styleUrls: ['./topNav.component.scss'],
    imports: [OnboardingInvitationComponent, WhatsappSupportComponent, ButtonModule, MenubarModule, ImageModule, ButtonComponent, DrawerModule, DatePipe, NgTemplateOutlet, RouterLink, RouterLinkActive, AccountImageComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TopNavComponent {
    readonly theme = inject(ThemeService);
    readonly aiChat = inject(AiChatService);
    @ViewChild(Menubar) private menubar?: Menubar;

    menuItems = input<IMenuItem[]>([]);
    readonly profile = input<IUserData | null>(null);
    readonly mobileNavigationOpen = signal(false);
    readonly supportUrl = whatsappSupportUrl;

    readonly isAdmin = input(false);

    private readonly router = inject(Router);
    private readonly cdr = inject(ChangeDetectorRef);
    private readonly accessService = inject(AccessService);
    private readonly accessHandlerService = inject(AccessHandlerService);
    private readonly runtime = inject(RuntimeContextService);
    private readonly appRefresh = inject(AppRefreshService);

    readonly ButtonColor = ButtonColor;
    readonly ButtonSize = ButtonSize;

    readonly isInstalledPwa = computed(() => this.runtime.isInstalledPwa());
    readonly isRefreshing = computed(() => this.appRefresh.isRefreshing());

    private readonly settingsMenu = inject(SettingsMenuService);
    readonly isMobile = this.settingsMenu.isMobile;

    async openSettings(): Promise<void> {
        this.mobileNavigationOpen.set(false);
        if (!this.settingsMenu.isMobile()) {
            await this.router.navigate(['/settings']);
            return;
        }

        const currentSettingsRoute = this.router.isActive('/settings', {
            paths: 'exact', queryParams: 'ignored', matrixParams: 'ignored', fragment: 'ignored',
        });
        if (currentSettingsRoute || await this.router.navigate(['/settings'])) {
            if (this.settingsMenu.isMobile()) this.settingsMenu.isOpen.set(true);
        }
    }
    refreshApp(): void { void this.appRefresh.refreshSharedState(); }

    private readonly currentUrl = toSignal(
        this.router.events.pipe(
            filter(e => e instanceof NavigationEnd),
            map(e => (e as NavigationEnd).urlAfterRedirects),
        ),
        { initialValue: this.router.url },
    );

    readonly setupReminder = inject(SetupReminderService);
    private readonly agent = inject(MyAgentService);
    readonly onboardingPath = ONBOARDING_PATH;
    readonly navigationItems = computed<IMenuItem[]>(() => {
        const items = this.menuItems();
        const owner = this.setupReminder.unfinishedOwner();
        if (!owner || this.agent.setupOwnerContext() !== owner) return items;

        const accountingIndex = items.findIndex(item => item.routerLink === '/book-keeping');
        const position = accountingIndex < 0 ? items.length : accountingIndex + 1;
        const resume: IMenuItem = {
            label: 'המשך ההיכרות',
            icon: 'pi pi-arrow-left',
            routerLink: this.onboardingPath,
            queryParams: { from: ONBOARDING_RESUME_NAV_SOURCE },
            styleClass: 'onboarding-resume-item',
        };
        return [...items.slice(0, position), resume, ...items.slice(position)];
    });
    readonly showOnboardingReminder = computed(() =>
        // Mobile already has the persistent resume action in the navigation drawer.
        !this.isMobile() && this.currentUrl().split(/[?#]/, 1)[0] === '/my-account' &&
        !this.aiChat.isOpen() && !this.mobileNavigationOpen() && !this.settingsMenu.isOpen()
    );

    readonly isOnDocCreate = computed(() => this.currentUrl().startsWith('/doc-create'));

    readonly access: { createDocument: ReturnType<typeof computed<FeatureState>> } = {
      createDocument: computed(() => this.accessService.getFeatureState(AppFeature.DOC_CREATE_BUTTON_PIVOT)),
    };

    onCreateDocumentClick(): void {
        this.mobileNavigationOpen.set(false);
      const result = this.accessHandlerService.handleFeatureAccess(AppFeature.DOC_CREATE_BUTTON_PIVOT);
      if (result.allowed) {
        this.router.navigate(['/doc-create']);
      }
    }

    constructor() {
        this.router.events.pipe(
            filter(e => e instanceof NavigationEnd),
            takeUntilDestroyed(),
        ).subscribe(() => {
            this.mobileNavigationOpen.set(false);
            if (this.menubar?.mobileActive) {
                this.menubar.mobileActive = false;
                this.menubar.hide();
                this.cdr.markForCheck();
            }
        });
    }
}