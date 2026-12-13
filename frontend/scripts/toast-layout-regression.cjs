// Run after npm ci in frontend and smoke-tests:
// node frontend/scripts/toast-layout-regression.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sass = require('sass');
const { chromium } = require('../../smoke-tests/node_modules/playwright');
const frontend = path.resolve(__dirname, '..');
const output = path.resolve(frontend, '../.verification');
fs.mkdirSync(output, { recursive: true });
const css = sass.compile(path.join(frontend, 'src/global.scss'), {
  loadPaths: [path.join(frontend, 'node_modules')], logger: sass.Logger.silent,
}).css;
// Reproduce the vertical inline positioning for each PrimeNG position and the
// empty container left behind after a message disappears, without auth/API data.
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let checks = 0;
  try {
    const context = await browser.newContext({ hasTouch: true });
    const page = await context.newPage();
    await page.route('**/*', route => route.abort());
    for (const width of [360, 388, 768, 769, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const position of ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right', 'center']) {
        const vertical = position.startsWith('bottom') ? 'bottom:20px' : position === 'center' ? 'top:50%;transform:translateY(-50%)' : 'top:20px';
        await page.setContent(`<style>${css}</style><button id="under" style="position:fixed;left:30px;top:100px;width:120px;height:45px">Underlying action</button><div class="p-toast p-component p-toast-${position}" style="position:fixed;right:20px;width:400px;${vertical}"></div>`);
        const empty = await page.locator('.p-toast').boundingBox();
        assert.equal(empty.height, 0, `${width} ${position}: empty toast must not cover page`);
        await page.evaluate(() => document.querySelector('#under').addEventListener('click', () => document.body.dataset.clicked = 'yes'));
        await page.locator('#under').tap({ timeout: 2000 });
        assert.equal(await page.locator('body').getAttribute('data-clicked'), 'yes');
        await page.locator('.p-toast').evaluate(e => e.innerHTML = '<button id="dismiss" style="height:70px;width:100%">Dismiss notification</button>');
        const active = await page.locator('.p-toast').boundingBox();
        assert.equal(active.height, 70, `${width} ${position}: active toast must fit its message`);
        if (width <= 768) {
          assert.equal(active.x, 12);
          assert.equal(active.width, width - 24);
        }
        if (position.startsWith('bottom')) assert.equal(active.y + active.height, 800 - (width <= 768 ? 80 : 20));
        else if (position.startsWith('top')) assert.equal(active.y, 20);
        else assert.equal(active.y + active.height / 2, 400);
        await page.evaluate(() => document.querySelector('#dismiss').addEventListener('click', () => document.querySelector('.p-toast').replaceChildren()));
        await page.locator('#dismiss').tap({ timeout: 2000 });
        assert.equal((await page.locator('.p-toast').boundingBox()).height, 0);
        if (position === 'top-right' && [388,1280].includes(width)) await page.screenshot({ path: path.join(output, `toast-empty-${width}.png`) });
        checks++;
      }
    }
    console.log(`PASS: ${checks} position/viewport cases; real touch, empty/active/dismissed geometry; compiled global.scss`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
