import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

// haruspex: a tlog viewer that reads the file in the browser; nothing is sent anywhere.
export default defineConfig({
  plugins: [
    solid(),
    {
      // sw.js gets this build's file list (precached, so the app works offline after the first visit) and a version
      // from it, so every new build installs as a new worker
      name: 'service-worker',
      generateBundle(_, bundle) {
        const files = Object.keys(bundle).filter((f) => f !== 'index.html').sort();
        const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 10);
        const source = readFileSync(resolve(import.meta.dirname, 'src/sw.js'), 'utf8').replace('__FILES__', JSON.stringify(files)).replace('__VERSION__', version);
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      },
    },
  ],
  base: './',
  build: { outDir: resolve(import.meta.dirname, 'dist'), emptyOutDir: true, target: 'esnext' },
});
