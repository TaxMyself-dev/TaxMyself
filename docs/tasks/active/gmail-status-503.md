# Gmail status returns 503 after connection

Base: 569270a7d47fde3f942744bca8ad3eff5602dd78.

The mailbox callback saved and verified the account. The status endpoint failed while reading document claims for import activity. The two business-number columns use different MySQL collations and the equality comparison raised ER_CANT_AGGREGATE_2COLLATIONS. The setup screen treats an unavailable status response as an empty mailbox list.

The lifecycle query compares the business identifiers by their exact bytes. It still matches the owner, run, and Drive identifier. No schema, OAuth, or response contract changes are required.

The original claims query reproduced the error in a read-only production probe. Keeping all other comparisons intact and applying the exact business identifier comparison alone succeeded. The regression test verifies the query uses this comparison and retains its run and owner parameters.

Deployment acceptance is an authenticated GET to integrations/google/gmail/sync-status returning 200 and listing the verified mailbox as connected after reloading setup.

Focused verification used the backend Jest runner with `--runInBand --runTestsByPath` for email-run-lifecycle.spec.ts, gmail-sync.service.spec.ts and integrations.controller.spec.ts. All 63 tests passed in 210 seconds with exit code 0. Focused tests compiled the changed backend graph. The full release suite and production build are pending the release workflow.
