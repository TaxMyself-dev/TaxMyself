import { build } from 'astro';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build as bundle } from 'esbuild';

// Build separately: no presenter HTML or scripts belong in the public landing dist.
const outDir = './.webinar-build';
await build({
  configFile: false,
  srcDir: './presenter',
  publicDir: './presenter/public',
  outDir,
  build: { inlineStylesheets: 'always' },
  vite: { build: { assetsInlineLimit: 0 } },
});
let html = await readFile(resolve(outDir, '2026/index.html'), 'utf8');
const scripts = [...html.matchAll(/<script[^>]+src="\/(.*?)"[^>]*><\/script>/g)];
if (!scripts.length) throw Error('Expected webinar scripts');
const result = await bundle({
  stdin: {
    contents: scripts.map(([, path]) => 'import ' + JSON.stringify('./' + path)).join(';'),
    resolveDir: resolve(outDir),
  },
  write: false, bundle: true, minify: true, format: 'iife',
});
for (const [tag] of scripts) html = html.replace(tag, '');
html = html.replace(/<link[^>]+rel="modulepreload"[^>]*>/g, '');
for (const asset of ['logo.svg', 'assets/Simpler-Regular.otf', 'assets/Simpler-Black.otf', 'assets/Simpler-Bold.otf']) {
  const type = asset.endsWith('svg') ? 'image/svg+xml' : 'font/otf';
  const data = await readFile('public/' + asset, 'base64');
  html = html.replaceAll('/' + asset, 'data:' + type + ';base64,' + data);
}
html = html.replace('</body>', () => '<script>' + result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script></body>');
if (/\/_astro\//.test(html) || !html.includes('thanksTitle')) throw Error('Incomplete webinar');
const dest = '../backend/src/assets/webinars';
await mkdir(dest, { recursive: true });
await writeFile(dest + '/2026.html', html);
