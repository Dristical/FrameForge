import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

const alias = {
  '@core': resolve(import.meta.dirname, 'src/core'),
  '@engine': resolve(import.meta.dirname, 'src/engine'),
  '@shared': resolve(import.meta.dirname, 'src/shared'),
  '@ui': resolve(import.meta.dirname, 'src/ui'),
};

export default defineConfig({
  main: {
    resolve: { alias },
    // aiHost runs as a separate utility process (model inference off the main process).
    // onnxruntime-node is a native module (installed with @huggingface/transformers): never bundle it.
    build: { rollupOptions: { external: ['onnxruntime-node'], input: { index: resolve(import.meta.dirname, 'src/main/index.ts'), aiHost: resolve(import.meta.dirname, 'src/main/aiHost.ts') } } },
  },
  preload: {
    resolve: { alias },
    build: { rollupOptions: { input: resolve(import.meta.dirname, 'src/preload/index.ts'), output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/ui'),
    resolve: { alias },
    plugins: [react()],
    build: { rollupOptions: { input: resolve(import.meta.dirname, 'src/ui/index.html') } },
  },
});
