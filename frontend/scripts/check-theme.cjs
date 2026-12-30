// Source-only check so the same rule runs in a working tree, CI and Docker.
// Historical, fixed-color art and print declarations have a per-file inventory.
// A changed inventory requires review, including if a color was removed.
const { readFileSync, readdirSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { join, relative } = require('node:path');

const root = join(__dirname, '..', 'src');
function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && path !== join(root, 'assets')) yield* sources(path);
    else if (entry.isFile() && /\.(?:html|css|scss|ts)$/.test(path) && !path.endsWith('.spec.ts')) yield path;
  }
}

// CSS named colors. Keep this list local to avoid depending on a transitive package.
const names = new Set('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(' '));

function literalColors(text) {
  // Allow SVG fragments, comments and the existing paired theme fallbacks.
  const css = text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|^\s*\/\/.*$/gm, '')
    .replace(/url\(\s*['"]?#.*?\)/g, '')
    .replace(/var\(\s*--night-[\w-]+\s*,\s*(?:[^()]|(?:rgba?|hsla?)\([^)]*\))*\)/gi, '');
  const color = /(?<![\w-])#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|(?<![.\w-])(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color(?=\(\s*(?:srgb|display-p3|rec2020|xyz)))\([^)]*\)|prefers-color-scheme/gi;
  const values = css.match(color) || [];
  // Limit keywords to color-bearing declarations and Angular bindings.
  const declarations = /(?:^|[\s;{'"])(?:[\w-]*color|background(?:-image)?|border[\w-]*|outline|(?:box|text)-shadow|fill|stroke|--[\w-]+)\s*[:=]\s*([^;{}\n]+)/gim;
  const bindings = /\[(?:style\.(?:[\w-]*color|background|border|fill|stroke)|attr\.(?:fill|stroke))\]\s*=\s*(["'])(.*?)\1/gi;
  for (const rules of [declarations, bindings]) {
    for (const match of css.matchAll(rules)) {
      const value = match.at(-1).replace(/\bButtonColor\.\w+/g, '').replace(/var\(\s*--[\w-]+\s*\)|url\([^)]*\)/gi, '');
      for (const word of value.toLowerCase().match(/[a-z-]+/g) || []) {
        if (names.has(word)) values.push(word);
      }
    }
  }
  return values.sort();
}

function check() {
  const aliases = readFileSync(join(root, 'theme/_legacy.scss'), 'utf8');
  const tokens = readFileSync(join(root, 'theme/_tokens.scss'), 'utf8');
  const [light, dark] = tokens.split('html[data-theme="dark"]');
  const known = new Set(aliases.match(/--night-[\w-]+(?=:)/g));
  for (const key of light.match(/--kit-[\w-]+(?=:)/g)) {
    if (!dark.includes(key + ':')) throw Error('Missing dark value for ' + key);
    known.add(key);
  }
  const baseline = require('./theme-exceptions.json');
  const current = {};
  for (const path of sources(root)) {
    const file = relative(root, path).replaceAll('\\', '/');
    if (file === 'theme/_tokens.scss') continue;
    const text = readFileSync(path, 'utf8');
    for (const [, name] of text.matchAll(/var\(\s*(--(?:night|kit)-[\w-]+)/g)) {
      if (!known.has(name)) throw Error(file + ': unknown theme token ' + name);
    }
    const values = literalColors(text);
    if (!values.length) continue;
    current[file] = createHash('sha256').update(JSON.stringify(values)).digest('hex');
    if (current[file] !== baseline[file]) {
      console.error(file + ': review direct colors or local system overrides. Use var(--kit-*) instead.');
      console.error([...new Set(values)].slice(0, 12).join(' '));
      process.exitCode = 1;
    }
  }
  for (const file of Object.keys(baseline)) {
    if (!current[file]) {
      console.error(file + ': remove obsolete theme exception');
      process.exitCode = 1;
    }
  }
}
if (require.main === module) check();
module.exports = { literalColors, sources, root };
