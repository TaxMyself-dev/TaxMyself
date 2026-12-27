# Hebrew SEO for six public landing pages

- Status: CLOSED
- Task manager: primary integration manager
- Worker and reservation owner: webinar chat 01a2843f-b382-7001-a24a-5f69b0b3572a
- Allocation: RELEASED W2, eharel-branch-1
- Base: 0b55cd1abc3266723c4de2ddc2a4d1e2c6652843
- Initial SEO scope: landing/ only. Use קיפאינטקס, search and sharing titles and descriptions for six public pages, and accurate WebSite, Organization and FAQ structured data matching visible content. Preserve layout, calculations and private webinar boundaries.
- Worker verifies reservation and clean base before applying its patch. Check landing build, rendered metadata and structured data, focused calculator and public/private regression checks. No server allocated.
- Worker commits locally and reports SHA, changed files, tests, risks and remaining processes. No other worker, integration, push or deployment in this assignment.

## Worker handoff and manager review

- Status history: WORKER_COMPLETE, then MANAGER_REVIEW. W2 remains reserved for its existing owner. Review only. No authorization to merge, push, release the slot or deploy.
- Reviewed commit 2d2ac6834f0388119153e20d78d841c812e14313. One commit above the assigned base, clean checkout. Worker stopped editing and reported temporary ports 45413 and 45414 stopped.
- Shared component tier. Eight files under landing only. SearchMeta, BaseLayout, calculator catalog, index and detail pages, FAQ content, Footer and tests/search-meta.mjs. No calculation, business, schema, Ionic or styling changes.
- Worker reported successful npm ci and npm run build after permission retries (6 pages), node tests/search-meta.mjs (6/6) and node tests/webinar-boundary.mjs (four calculators and private deck). Worker reported equivalent layouts and CSS. Worker browser check was pending after local preview access errors.
- Manager reviewed added and removed lines, metadata, FAQ data reuse, JSON escaping, scope and git show --check (exit 0). Reused worker build and test evidence.
- Manager inspected local Chrome screenshots of the opened first FAQ and copyright at widths 320, 390 and 1440 CSS pixels. Text remained readable without clipping or overlap. Year wraps to a second centered line at 320. No horizontal overflow in any of 18 page/width checks across the home page, index and four calculators. Tested local built output via loopback, with external assets restricted. The temporary review servers exited.
- No blocking finding. Search indexing and third-party share previews were not tested live. No production access or delivery.

## Authorized resumption for public pricing

- Same W2 owner and reservation. Resume at reviewed SEO commit 2d2ac6834f0388119153e20d78d841c812e14313. Recheck assignment before editing and committing.
- Update the landing page plan section to match WebinarPricing.astro features and regular monthly prices before VAT. Start ₪69, Smart ₪109, Pro ₪169. Show representation separately at ₪180 for עוסק פטור and ₪400 for עוסק מורשה per month. Exclude webinar offers and discounts.
- Preserve the existing design. Leave billing, calculations, private webinar and backend untouched.
- Verify rendered prices, features, absence of promotions and mobile/desktop layout. Build updated landing once and check affected SEO and webinar boundaries. Provide a loopback preview URL and report the active port and process if retained for review.
- Return local commit and evidence for manager review. No integration, push or deployment.

## Pricing handoff and review

- WORKER_COMPLETE → MANAGER_REVIEW. W2 remains reserved for the same owner pending Elazar's visual review. Keep http://127.0.0.1:45413/#pricing available. No integration, push or deployment authorized.
- Reviewed 2d2ac6834..d3b4a29fd9d2571fddefe7b58cbf99c06c0b4828. Clean W2, git show --check passed. Only landing/src/components/Pricing.astro, landing/src/data/pricing.ts and landing/tests/pricing.mjs changed. Regular prices, quotas and separate fees match the webinar. No billing changes.
- Worker reported six-page build success and passing node tests/pricing.mjs after fixing the test selector (3 plans, 12 rows, 2 fees, 3 registration links). All links retain the same registration URL. Signup and billing were not exercised.
- Manager verified updated landing output with node tests/search-meta.mjs (6 pages) and node tests/webinar-boundary.mjs (4 calculators, private 18-slide deck). Local browser review passed at desktop widths 1280/1440 and emulated 390 mobile, including expanded comparison. No blocking findings.

## Integrated candidate

- Elazar authorized website delivery in the webinar chat. Git only here. Hosting and Google follow-up remain with that chat.
- Main preflight before integration: frontend start-local.js defaults 4200, no .local-ai-dev/ports.json or conflicting Angular serve options, environment.ts http://localhost:3000/, backend .env PORT=3000, no conflicting shell or process overrides. Listeners confirmed on 4200 and 3000.
- Candidate 0b7f227b0 combines fetched origin/main 0b55cd1ab with W2 d3b4a29fd and task documentation. Local-only demo 9aa5572cf excluded. Preserve its work and reconcile local main before delivery.
- Integration landing/dist built via npm.cmd run build (six pages, sitemap). node tests/pricing.mjs, node tests/search-meta.mjs and node tests/webinar-boundary.mjs passed on this output. Git diff --check passed. Landing tree de66413020c47e90dd919ad01565a3f02c61829d. No hosting changes.

## Git delivery

- VERIFIED → PUSHED. Refreshed base 471c547a1 already contained demo 9aa5572cf. Main ports rechecked at 4200 and 3000 with API http://localhost:3000/. Merged the remote history without rewriting. Only landing and task/manager documentation changed against that base.
- The landing tree and webinar test input were identical to the integrated build above. Reused its passing checks. git diff --check passed. Verified c25d93b45d7a265af488cb74c8e7d93b81f07b6c on local main, origin/main and both integration refs after normal atomic push. No divergence.
- W2 held for webinar chat handoff through separate Hosting review. No deployment or Google indexing action by the integration manager.
- Hosting handoff completed. W2 returned clean and synchronized. See 2026.md.
