import { defineConfig } from 'tsdown';
export default defineConfig([
  {
    entry: ['lib/types/index.js'],
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    deps: { neverBundle: [/^@deepseek-ai\//] },
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
  },
]);
