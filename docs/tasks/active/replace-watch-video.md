# Direct video replacement for /watch

W1, codex/replace-watch-video, owner shmuel-mainvideo-01a2c160.
Base 9d5dedf3cd97517f3164569b08f10bc148713020. No schema or hosting change.

Admin → Content → Shared videos → החלפת סרטון → select an H.264 MP4
(up to 24 MiB) → אישור החלפה. Selection alone does not publish. Cancel clears
the choice. Only /watch has this action. No gallery, flyer or title editing.

The authenticated admin endpoint checks the existing MP4 envelope and writes
marketing-videos/assets/expenses/video.mp4 with the generation precondition
from the list (0 when missing). A stale selection returns 409. The player uses
the replacement when present. Otherwise playback continues via the imported
asset or original static file. The PNG stays at its previous source, including
the static fallback for a direct replacement before import. Keep those files
available. A replacement suppresses the legacy import. The expenses counter
remains cumulative. No in-app history. To restore a prior video, upload its
saved MP4 again. Release backend before admin and verify bucket permissions
for reading metadata, signing reads, creating and overwriting this object.

## Local verification

Node 20.20.2, NG_BUILD_MAX_WORKERS=2. Tests used storage and HTTP doubles.
- backend: `npm test -- --runInBand --runTestsByPath src/campaigns/campaigns.spec.ts src/guards/admin-endpoints-security.spec.ts` passed 14/14.
- frontend: `npm run check:theme` passed. `node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.admin-videos.spec.json --include='src/app/pages/admin-panel/admin-videos.component.spec.ts' --include='src/app/pages/admin-panel/admin-content.component.spec.ts' --include='src/app/pages/admin-panel/admin-panel.page.spec.ts' --progress=false` passed 11/11.
- No production or cloud access, live replacement, push, or main integration.
- backend `npm run build` and frontend `npm run build -- --configuration production --progress=false` passed. CommonJS and initial size warnings (4.12 MB vs 2 MB target, also seen before this change).
- Staged diff check passed, no new Ionic usage. WORKER_COMPLETE. No server or demo held. Await separate local main approval.

## All campaigns — supersedes the original-only design above

Resumed from 74625b8f932d1ca824c5b3e4dc2b707866628ed1 on W1 by
shmuel-editvideos-01a2c160. Base main remained 9d5dedf3cd97517f3164569b08f10bc148713020.

Every admin row now offers עריכה and העתקת קישור. Title and both media are
independently optional when editing. Save at least one change. The original
uses expenses as its permanent identifier. Neither the slug nor the counter
is written during an edit. The local-time date is taken from the storage
manifest's updated metadata, independent of playback. For the static original,
no date is known until import or edit. The previous original-only endpoint
and fixed override object were an undeployed development step.

The slug manifest is conditionally replaced using its storage generation.
New uploads use fresh asset IDs. Untouched media still resolve via previous
IDs, the original manifest or the static fallback. A stale writer receives
409. Old private versions are retained, which consumes storage. There is
no history UI. To revert an edit, upload the prior MP4 or flyer and restore
the prior title as needed. No gallery or slug editing.

Roll out the server before the landing and admin targets. Both /watch and
/watch/** must reach the server. Do not leave a static watch/index.html that
would mask the server-rendered title and sharing tags. Keep the original
versioned MP4 and PNG files. Check both URL shapes, image and media response,
shared preview, contacts, registration and counts after authorized release.
A new flyer changes the image query parameter. Messaging clients may still
reuse cached cards. No live access, Firebase writes, WhatsApp check or deploy.

### Follow-up verification
- Node 20.20.2. Backend command above passed 16/16 before adding lost-ack handling and its regression test. Guard inputs remained unchanged.
- The Angular command above initially passed 11/12. Fixed the missing DatePipe via CommonModule, then passed 12/12 in ChromeHeadless.
- landing: `npm run build`, `node tests/watch.mjs`, `node tests/search-meta.mjs`, `node tests/webinar-boundary.mjs` passed. Page assertions moved to Nest tests for the dynamic root.
- Final backend `npm test -- --runInBand --runTestsByPath src/campaigns/campaigns.spec.ts` passed 12/12 with simulated storage. Backend `npm run build` and frontend `npm run build -- --configuration production --progress=false` passed with the prior Angular CommonJS and 4.12 MB initial size warnings.
- `git diff main --check` passed and the frontend word diff had no new Ionic usage. WORKER_COMPLETE. No demo, no held processes. Separate approval required to integrate.
