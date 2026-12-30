const assert = require('node:assert/strict');
const test = require('node:test');
const { literalColors } = require('./check-theme.cjs');

test('rejects direct CSS, Angular style bindings, SVG, chart colors and local OS overrides', () => {
  for (const source of [
    "border:1px solid white", "color:rebeccapurple", `[style.color]="valid ? 'red' : 'green'"`,
    'border: 1px solid #abc', 'color:white', 'background: rgb(2 3 4 / 50%)',
    '[style.color]="active ? \'#123456\' : \'#123456ab\'"', '<path fill="#ffff"/>',
    'const series = { color: "#45C486" }', '@media(prefers-color-scheme: dark)',
  ]) assert.ok(literalColors(source).length, source);
});

test('allows semantic tokens, paired fallbacks, comments and SVG fragments', () => {
  for (const source of [
    'color:var(--kit-ink)', 'border:1px solid var(--night-line, #abc)',
    'background: var(--night-panel, rgba(24, 22, 31, 0.18))',
    'fill:url(#abc)', "theme.color('ink')", '/* color: red */',
  ]) assert.deepEqual(literalColors(source), [], source);
});
