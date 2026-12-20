import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const alias = { '@shared': resolve(__dirname, 'src/shared') };

// Only the native module stays outside the bundle; everything else is bundled so the
// main and data processes each start from one file.
const bundled = [
  'ai',
  '@ai-sdk/deepseek',
  'zod',
  'linkedom',
  '@mozilla/readability',
  'sanitize-html',
  'virtua',
];

export default defineConfig({
  main: {
    resolve: { alias },
    build: { externalizeDeps: { exclude: bundled } },
  },
  preload: {
    resolve: { alias },
    build: { externalizeDeps: { exclude: bundled } },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: { alias },
    plugins: [svelte({ configFile: resolve(__dirname, 'svelte.config.mjs') })],
  },
});
