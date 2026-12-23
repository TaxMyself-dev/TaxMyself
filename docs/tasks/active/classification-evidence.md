# Evidence references and manual classification review

- Status: `WORKER_COMPLETE`
- Branch: `codex/classification-evidence`
- Base commit: `395cf0bfcee4b2fda80fcda45e62338687fab08e`

Automation supplies excerpts of original sources with row-scoped references and resolves the provider's selections before applying the existing evidence, purpose, catalog, and write checks. Prior dialogue remains context, while the latest user answer is a distinct original source.

Evidence failures go to manual review. The Home link uses the existing owner-scoped notice and opens a chat draft containing the saved answer. Manual items do not join normal clarification or technical retry batches. Chat classification retains the existing confirmation flow. No schema migration is required. Public preview clients retain their existing request and response format.

Verification covers the bulk model contract, the guarded automatic writer, continuation routing, and the Home link. A read-only check uses the actual Feezback transaction and its saved answer with simulated model output. It checks literal reconstruction, rejection of an invented citation and a foreign row reference, and manual review without automatic retry.

## Verification results

- Backend Jest: 145 tests across the two runs. The first run passed three suites and found two stale fixture expectations. The targeted rerun of the two affected suites passed 112 tests. Production compilation passed with `npm run build`.
- Feezback DEV transaction 17243: the read-only local diagnostic reconstructed the original merchant and saved answer, rejected rewritten text and a foreign reference, and verified the manual-review route. A single explicitly authorized OpenAI Responses API call then returned a business proposal with the subcategory ספקים. The exact citations passed the existing validator. The transaction item and classification record were unchanged.
- Home continuation: 7 Chrome Headless specs passed. The manual-review link was visible and within the banner at 320px and 1024px. Karma emitted an existing no-expectations warning for the owner-switch spec.
- Frontend production build passed with `npm run build -- --configuration production`. Angular emitted bundle/style budget and CommonJS optimization warnings.
