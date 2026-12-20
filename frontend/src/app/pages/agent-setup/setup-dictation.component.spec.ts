import { TestBed } from '@angular/core/testing';
import { AgentVoice } from '../dev-agent/agent-voice';
import { SetupDictationComponent } from './setup-dictation.component';

it('shows microphone startup feedback before rendering bars at their measured levels', () => {
  TestBed.configureTestingModule({ imports: [SetupDictationComponent] });
  const fixture = TestBed.createComponent(SetupDictationComponent);
  const voice = new AgentVoice();
  fixture.componentRef.setInput('voice', voice);
  fixture.componentRef.setInput('mine', true);
  voice.state.set('connecting');
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  expect(host.querySelector('button .pi-spinner')).not.toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toContain('מתחברים למיקרופון');
  expect(host.querySelector('.wave')).toBeNull();

  voice.levels.set([.25, 1]);
  voice.state.set('recording');
  fixture.detectChanges();
  const bars = Array.from(host.querySelectorAll<HTMLElement>('.wave i'));
  expect(bars.map(bar => bar.style.transform)).toEqual(['scaleY(0.54)', 'scaleY(1)']);
  expect(host.querySelector('button .pi-spinner')).toBeNull();
});
