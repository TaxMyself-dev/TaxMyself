# watch-campaign — branded video sharing
- Owner: shmuel-watch-01a2c160, W1, codex/watch-campaign
- Base: 013920fe06796e3e0ad81745c566d0f1104b2101
- Scope: public marketing landing only. Main preflight before authorized docs-only merge verified 4200/3000 and http://localhost:3000/ with no PORT override. W1 ports 4211/3011 unchanged.
- Acceptance: /watch opens the expenses video directly with the latest flyer as share metadata, registration, phone and WhatsApp. New campaigns can use separate stable paths.
- No feature integration, push or production access. Verify static output and affected sharing and webinar boundaries.

## Handoff — WORKER_COMPLETE
- Stable /watch uses the original V13 MP4 and the final vertical flyer. Add future videos under landing/public/media/watch with versioned filenames and append a unique, lowercase slug entry in landing/src/data/watch.mjs. Keep prior entries unchanged. Each generates /watch/<slug>/ and its own Open Graph image.
- Verified in landing with Node 20.20.2: npm run build (7 pages), node tests/watch.mjs, node tests/search-meta.mjs (6 existing pages), node tests/webinar-boundary.mjs (4 calculators, 18 slides). Local Astro preview /watch opened at 390x844 and video playback advanced. Registration, phone and WhatsApp visible.
- Only the public contact href on watch pages is excluded from the private webinar number check. Presenter markup and other copies remain prohibited.
- Browser closed and preview stopped. No production or WhatsApp checks. Feature integration, push and release pending separate gates.

## Local integration
Shmuel approved fast-forward to 0e1f041d0c1dc2df1cdd69a1c11ac5cf027cfb14 from 013920fe0. Confirmed main 4200/3000, http://localhost:3000/, no PORT override. On local main, Node 20.20.2 in landing: npm run build (7 pages), node tests/watch.mjs, node tests/search-meta.mjs and node tests/webinar-boundary.mjs all passed. No new Ionic usage. W1 released. Manual local verification and push approval pending. No production access.
