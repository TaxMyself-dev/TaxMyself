import { definePreset } from '@primeng/themes';
import Aura from '@primeng/themes/aura';

// Keep Aura's original light theme. Dark semantic tokens propagate to overlays
// mounted directly under body as well as component-local controls.
const appPreset = definePreset(Aura, {
  semantic: {
    colorScheme: {
      dark: {
        surface: {
          950: 'var(--kit-page)', 900: 'var(--kit-panel)', 800: 'var(--kit-soft)',
          700: 'var(--kit-line)', 600: 'var(--kit-field)', 500: 'var(--kit-field)',
          400: 'var(--kit-muted)', 300: 'var(--kit-muted)', 200: 'var(--kit-ink)',
          100: 'var(--kit-ink)', 50: 'var(--kit-ink)', 0: 'var(--kit-ink)',
        },
        primary: { color: 'var(--kit-action)', contrastColor: 'var(--kit-page)', hoverColor: 'var(--kit-good)' },
        highlight: { background: 'var(--kit-mint)', color: 'var(--kit-good)' },
        text: { color: 'var(--kit-ink)', hoverColor: 'var(--kit-ink)', mutedColor: 'var(--kit-muted)' },
        content: { background: 'var(--kit-panel)', borderColor: 'var(--kit-line)', hoverBackground: 'var(--kit-hover)' },
        formField: {
          background: 'var(--kit-panel)', disabledBackground: 'var(--kit-soft)', borderColor: 'var(--kit-field)',
          focusBorderColor: 'var(--kit-focus)', invalidBorderColor: 'var(--kit-red)', color: 'var(--kit-ink)',
        },
        overlay: {
          select: { background: 'var(--kit-float)' }, popover: { background: 'var(--kit-float)' },
          modal: { background: 'var(--kit-float)' },
        },
      },
    },
  },
});

export const appTheme = { preset: appPreset, options: { darkModeSelector: '[data-theme="dark"]' } };
