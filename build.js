import { cp, mkdir, rm } from 'node:fs/promises';
import { vueTemplatePlugin } from './vue-template-plugin.js';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

const popup = await Bun.build({
  entrypoints: ['./src/popup/popup.html'],
  outdir: 'dist',
  target: 'browser',
  minify: true,
  define: {
    __VUE_OPTIONS_API__: 'true',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false'
  },
  plugins: [vueTemplatePlugin()]
});
if (!popup.success) {
  console.error(...popup.logs);
  process.exit(1);
}

const background = await Bun.build({
  entrypoints: ['./src/background.js'],
  outdir: 'dist',
  target: 'browser',
  format: 'iife',
  minify: true,
  naming: 'background.js'
});
if (!background.success) {
  console.error(...background.logs);
  process.exit(1);
}

await cp('manifest.json', 'dist/manifest.json');
await cp('icons', 'dist/icons', { recursive: true });
console.log('dist ready:', [...popup.outputs, ...background.outputs].map(file => file.path).join(', '));
