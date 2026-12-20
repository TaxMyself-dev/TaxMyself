# Dev GA4

- Base `e54d6b684` on `codex/dev-ga4`. GA4 stream `G-K8B1TC0DKB` is enabled only by the Angular `dev` environment replacement.
- Screen views use an allowlist in `DevAnalyticsService`. The tag receives fixed page titles and synthetic paths. The current URL, query parameters, real referrer, user IDs, and form values are excluded from application-supplied analytics fields.
- Registration funnel uses `registration_started`, each reached form step, `registration_submitted`, and `sign_up`. Some form steps are optional or bypassed by company registration. Use separate paths or open funnels where required.
- Document funnel uses `document_started`, recipient and line readiness, `document_ready`, `document_issue_requested`, `document_submitted`, and `document_issued`. Recipient and line readiness can occur in either order. Preview and allocation request are optional events. A document awaiting allocation is not counted as issued.
- `onboarding_started`, `open_banking_connected`, and `email_connected` use app entry or verified connection completion signals. The analytics implementation makes no schema, accounting, or provider contract changes.
- Enhanced measurement is disabled in the Dev stream. Use GA4 DebugView with Tag Assistant and synthetic Dev accounts to verify events for end-to-end user flows.
