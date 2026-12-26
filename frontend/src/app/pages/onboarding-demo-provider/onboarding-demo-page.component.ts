import { Component, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { OnboardingDemoProviderComponent } from './onboarding-demo-provider.component';
import { MyAgentService } from '../../components/my-agent/my-agent.service';

@Component({
  standalone: true,
  styles: [':host { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }'],
  imports: [OnboardingDemoProviderComponent],
  template: `@if (agent.context(); as owner) {<app-onboarding-demo-provider #provider [attemptId]="attempt" [ownerUid]="owner" (returned)="returned($event, provider.state?.provider)" />}`,
})
export class OnboardingDemoPageComponent {
  readonly agent = inject(MyAgentService);
  readonly attempt = inject(ActivatedRoute).snapshot.paramMap.get('id') || '';
  private router = inject(Router);
  returned(target: 'onboarding-connections' | 'settings-connections', provider: string) {
    return this.router.navigateByUrl(target === 'onboarding-connections' ? '/agent/setup' : '/settings?section=' + (provider === 'bank' ? 'banking' : 'permissions'));
  }
}
