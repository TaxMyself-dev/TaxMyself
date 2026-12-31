# AI assistant onboarding reminder

The dashboard renders the [Figma reminder](https://www.figma.com/design/E6ehoDZ8fwDpKd1eSbbGB6/Keep-In-Tax?node-id=3254-70731&m=dev) beneath the AI assistant button. The signed-in owner's first name supplies the greeting, and the existing onboarding status endpoint determines which business needs attention. The existing per-login invitation handling controls redisplay. Closing the reminder restores focus to the assistant button, and continuing opens the existing setup entry for the selected business.

The desktop popover uses the exported Figma bubble, glow, and close assets. The mobile navigation renders the same reminder as a flexible card to fit the viewport. The desktop animation respects the browser's reduced-motion preference.

Scope is frontend presentation and existing setup navigation. Schema, production settings, accounting, and external API contracts are unchanged.

## Verification

Tested the popup source on base `78b167fa2` before the documentation-only record was appended. Independent frontend `npm ci` completed at 15:03:36 local time with exit 0. An earlier test launched during installation failed on missing dependencies. With installation complete, the focused runner needed Node types and then a visible Ionic fixture. The final run compiled Angular templates and passed 20 tests in each browser. Chrome reported a 1407 px desktop viewport and a 489 px mobile viewport.

Run from `frontend` with the worktree's ignored test configurations under `.angular`.

```powershell
node node_modules/@angular/cli/bin/ng.js test --watch=false --progress=false --browsers=ReminderDesktop,ReminderMobile --ts-config=.angular/tsconfig.ai-onboarding-reminder.json --karma-config=.angular/karma.ai-onboarding-reminder.cjs --include=src/app/pages/agent-onboarding/onboarding-invitation.component.spec.ts --include=src/app/components/topNav/topNav.component.spec.ts
```

Final execution used command session 49123. Its timestamps and exit code 0 are in `frontend/.angular/ai-onboarding-reminder-visible.log`. The Angular test compilation covered the changed templates and their navigation consumer. No production build or authenticated live-backend run was performed.

## Compilation follow-up

On base c0ab1c0b5, the mobile navigation profile block incorrectly referenced the AI trigger's owner alias. Restoring the profile alias removes the TS2339 errors. The first production attempt then reported a 6-byte stylesheet budget error in setup.component.scss. Consolidating two identical mailbox selectors retains all declarations and preserves the production budget.

The final checks on the corrected source both exited 0 in command session 20006. The focused Chrome run passed 22 cases across desktop and mobile using TopNav and owner setup render specs. The full production build completed with warnings. The local verification logs are template-fix-focused-final.log and template-fix-build-final.log, with timestamps and exit codes.

## Dark theme follow-up on 55fa66c64

The desktop bubble and pulse SVGs both contain white fill. The dark panel covers their shared interior including the pointer. Keep the inset clip aligned if the 539 × 137 assets change. The original light images, mobile menu and reminder flow remain unchanged.

Verified from frontend with npm run check:theme and the following command (16 tests per browser, 32 passed).

```sh
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.theme.spec.json --include=src/app/components/topNav/topNav.component.spec.ts
```

An isolated Chrome preview with the component styles and assets also showed readable Hebrew, a dark label on lime, a visible close icon and the gradient outline during the pulse in both themes. No signed-in end-to-end run.

Local integration check against main 55fa66c64: node frontend/scripts/start-local.js --print-config confirmed frontend 4200, backend 3000 and http://localhost:3000/. Angular serve, backend .env PORT and process checks showed no conflicting override. The candidate retains the exact frontend tree tested at 7ea6bacde.
