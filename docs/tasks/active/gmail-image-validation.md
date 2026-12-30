# gmail-image-validation — inspect pixels before skipping small square images

W3 / codex/gmail-image-validation / shmuel-image-validation-3012. Manager /root.
Reviewed base 6c3b92473c88a391e24b48ba2f53c2dab2e2e39a, including the original intake-image-policy change.
Local worker only. No mailbox, provider, database or production access. Manager records delivered SHA and controls release.

## Acceptance and risk

- Preserve opaque square receipt thumbnails even with a generated filename and no mail keyword. Compare decoded pixels, keep nonuniform opaque squares and preserve ambiguous low-contrast images. The 175×168 pale tile remains eligible for AI because low contrast also occurs on scans.
- Keep existing generated tiny icons, dividers and context-sensitive strips. For larger generated squares up to 144 pixels require a solid fill or at least 65% of pixels below alpha 32. A solid fill with accounting context must be pure white. For other names accept only near-square PNGs up to 32 pixels with at least 70% transparency and no accounting keyword in the filename. Keep sparse graphics with four or more separate ink bands for analysis.
- This is a heuristic. A very small transparent receipt with few lines can resemble an icon. No source deletion, migration, accounting change, new dependency or active data cleanup. Existing recovery paths and the strict negative-decision gate are unchanged.

## Verification

Backend domain and direct callers, from backend:

```sh
npm test -- --runInBand --runTestsByPath src/integrations/utils/email-image-asset.spec.ts src/email-intake/attachment-rejected.spec.ts src/email-intake/email-intake-runs.spec.ts src/integrations/services/gmail-reader.service.spec.ts
```

Exit 0, four suites, 74 passed, 49.947 s. Synthetic PNG and JPEG thumbnails, transparent rows, cutoff cases, accounting names, single-pixel differences and damaged payloads covered. Manager handles real sample replay and backend build. No unrelated suite or release verification. No task-owned server, demo or hold.

Manager-reported local replay on the final filter skipped 17/20 decorative samples with accounting context and 18/20 without (previously 9 and 17). All 17 receipt controls survived three tested sizes under both settings. This sample does not establish general accuracy.
