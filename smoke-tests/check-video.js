// Exercise Playwright's own FFmpeg resolution, including custom browser caches.
const { mkdtemp, rm, stat } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { chromium } = require("playwright");

async function checkVideo() {
  const dir = await mkdtemp(join(tmpdir(), "keepintax-video-"));
  try {
    const browser = await chromium.launch({ channel: process.argv[2] || "chrome" });
    try {
      const context = await browser.newContext({ recordVideo: { dir } });
      const page = await context.newPage();
      const video = page.video();
      await context.close();
      if (!(await stat(await video.path())).size) {
        throw new Error("FFmpeg produced an empty recording");
      }
    } finally {
      await browser.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

checkVideo().catch((error) => {
  console.error(error.message);
  console.error(
    "[SMOKE FATAL] Playwright video preflight failed. Check the browser channel and run 'npx playwright install ffmpeg' in smoke-tests.",
  );
  process.exitCode = 1;
});
