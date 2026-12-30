# admin-videos — publish videos from the admin console
Owner shmuel-videos-01a2c160, W1, codex/admin-videos, base 8af5e14b8d4f08b922921f3edbfc6115e00a5767. W1 4211/3011.
Acceptance: authenticated administrators can publish an MP4 and flyer to a unique slug, copy the public URL and read playback starts. Preserve the original /watch and contact links. Render sharing metadata without JavaScript. Verify using isolated storage doubles and local builds. No schema, production access, push or main integration.

## Hosting and operating notes

- One initial release needs the Nest service, landing target (including its Firebase Hosting rewrite and static player assets) and Angular admin. The app target remains separate. The existing /watch index takes precedence over the rewrite. New slugs use the server-rendered /watch/<slug> page, including absolute flyer metadata. Keep the production hostname and service mapping aligned. Any future staging hosting target needs its own matching service.
- Use the existing Firebase Admin bucket. Keep marketing-videos/ private to the service account with object create, read, list, update, delete and signed read URL capability. No public bucket policy, SQL migration or new service is needed. Uploaded objects use independent UUIDs. Conditional creation publishes the manifest only after both assets exist. No user-supplied paths or HTML are rendered as markup. Uploaded videos must already use browser-compatible H.264 MP4, preferably AAC audio. Container checks are not full decoding or transcoding.
- Opening the link or fetching the flyer does not increment the count. The player reports the first playing event per document. Anonymous playback IDs deduplicate immediate retries. Counters use 16 shards per slug with conditional updates and bounded recent IDs. Counts are approximate. Reloads with playback count again, blockers and outages can lose events, and automated submissions are possible. No viewer identity is collected by this feature.
- Release checks for an authorized operator include a small public test campaign on the target environment, actual WhatsApp preview and mobile playback through the hosting rewrite, a count refresh, and confirmation that /watch and its registration/phone/chat links still work. No deployment or live cloud tests performed here.

## Local verification on codex/admin-videos (Node 20.20.2)

- backend — `npm run build` and `node_modules/.bin/tsc -p tsconfig.build.json --noEmit --incremental false` passed. An earlier incremental check reported TS2339 on bulk-preview.domain.ts. The clean check passed without changing that file.
- backend — `npm test -- --runInBand --runTestsByPath src/campaigns/campaigns.spec.ts src/guards/admin-endpoints-security.spec.ts` passed 5 guard and 4 campaign cases with one connection reset. After binding the test app to a local ephemeral port, `npm test -- --runInBand --runTestsByPath src/campaigns/campaigns.spec.ts` passed 5/5. Storage was simulated.
- landing — `npm run build`, `node tests/watch.mjs`, `node tests/search-meta.mjs` and `node tests/webinar-boundary.mjs` passed. Local 390×844 playback with the V13 asset and simulated counter endpoint produced one event.
- frontend — `node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.admin-videos.spec.json --include='src/app/pages/admin-panel/admin-videos.component.spec.ts' --include='src/app/pages/admin-panel/admin-content.component.spec.ts' --include='src/app/pages/admin-panel/admin-panel.page.spec.ts' --progress=false` passed 8/8 before the theme token correction. No new Ionic usage in the staged word diff.
- frontend — `npm run build -- --configuration production --progress=false` passed after correcting the theme token, with warnings including CommonJS and 4.12 MB initial bundle vs 2 MB budget.

WORKER_COMPLETE. Local feature only. Test server stopped. Await Shmuel’s approval for local main integration, then manual verification and separate push authorization.

## Original media transfer — follow-up to f381f2247

Resumed codex/admin-videos in W1. Local main 3684863d8 differs from the original base only in coordination policy documents. No feature integration authorized.

1. Deploy the API first through the normal approved process, then the landing rewrite, /watch page and admin. Retain expenses-v13.mp4 and expenses-v5.png on Hosting. Verify the two original asset endpoints redirect to those static files before import. The page and its existing contacts stay in Astro.
2. An authorized admin selects the one-time transfer action on the /watch row. No file selection required. The endpoint accepts no source URL, verifies both exact file hashes and preserves the PNG bytes. Both private objects must finish before the conditional expenses manifest creation. Repeated requests return success for the same published record. The original slug cannot be claimed by a new upload.
3. Confirm one /watch row with the prior count. Verify /watch/expenses/video.mp4 issues a signed URL and /watch/expenses/flyer.png returns the PNG after caches expire. Recheck mobile playback, sharing and a subsequent count refresh. No retroactive view estimates. If an import result is uncertain, refresh before retrying. A landing rollback to the previous static asset URLs leaves storage and counts intact.

Local checks with Node 20.20.2 on the follow-up:
- backend — npm test -- --runInBand --runTestsByPath src/campaigns/campaigns.spec.ts passed 7/7 with simulated fetch and storage.
- frontend — npm run check:theme and the exact ChromeHeadless command above passed 9/9. Full Angular production build evidence above is from the preceding revision only.
- landing — npm run build, node tests/watch.mjs, node tests/search-meta.mjs and node tests/webinar-boundary.mjs passed.
- No live access, cloud writes, deployment or WhatsApp check. Both original files remain available for the initial import and rollback.

Backend npm run build passed. No added Ionic usage. WORKER_COMPLETE. Await separate main integration approval.
