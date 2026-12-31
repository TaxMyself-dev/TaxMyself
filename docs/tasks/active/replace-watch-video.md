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
