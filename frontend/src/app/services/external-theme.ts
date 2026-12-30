/** A popup or hosted frame cannot inherit the parent's CSS custom properties.
 * Copy only known colors from the active palette, never document/user data. */
export function externalTheme(rules: string): string {
  const root = document.documentElement;
  if (root.dataset['theme'] !== 'dark') return '';
  const style = getComputedStyle(root);
  const colors = ['page', 'panel', 'soft', 'ink', 'muted', 'line', 'field', 'action', 'focus', 'red', 'good'];
  const tokens = colors.map(key => {
    const color = style.getPropertyValue('--kit-' + key).trim();
    return /^#[0-9a-f]{6}$/i.test(color) ? '--' + key + ':' + color : '';
  });
  return ':root{color-scheme:dark;' + tokens.join(';') + '}' + rules;
}
