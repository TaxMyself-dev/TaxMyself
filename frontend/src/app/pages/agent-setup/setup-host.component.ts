import { Component, inject } from '@angular/core';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { SetupComponent } from './setup.component';

/** Do not create onboarding, polling or dialogs before owner AI access and admin/demo rollout eligibility are confirmed. */
@Component({
  selector: 'app-owner-setup-host',
  standalone: true,
  imports: [SetupComponent],
  template: '@if (agent.onboardingContext()) { <app-owner-setup /> }',
})
export class SetupHostComponent {
  readonly agent = inject(MyAgentService);
}
