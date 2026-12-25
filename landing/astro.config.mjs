import { fileURLToPath } from 'node:url';
// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// https://astro.build/config
export default defineConfig({
  site: 'https://keepintax.co.il', // update when production domain is confirmed
  vite: {
    server: {
      fs: {
        allow: ['.', fileURLToPath(new URL('../frontend/src/app/shared/calculators/', import.meta.url))],
      },
    },
  },
  integrations: [sitemap({ filter: (url) => !new URL(url).pathname.startsWith('/webinar/') })],
});
