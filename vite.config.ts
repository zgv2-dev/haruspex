import { createHash } from 'node:crypto';
import { cpSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

const CESIUM = 'node_modules/cesium/Build/Cesium';

// haruspex: a tlog viewer that reads the file in the browser; nothing is sent anywhere.
export default defineConfig(({ command }) => ({
  // the dev server reads Cesium's assets straight from node_modules
  define: { CESIUM_BASE_URL: JSON.stringify(command === 'build' ? './cesium/' : '/node_modules/cesium/Build/Cesium/') },
  plugins: [
    solid(),
    {
      // Cesium's workers, textures and widget styles are fetched at run time from CESIUM_BASE_URL
      name: 'cesium-assets',
      apply: 'build',
      writeBundle(opts) {
        for (const d of ['Workers', 'ThirdParty', 'Assets', 'Widgets']) cpSync(resolve(import.meta.dirname, CESIUM, d), resolve(opts.dir!, 'cesium', d), { recursive: true });
      },
    },
    {
      // sw.js gets this build's file list (precached, so the app works offline after the first visit) and a version
      // from it, so every new build installs as a new worker
      name: 'service-worker',
      generateBundle(_, bundle) {
        const files = Object.keys(bundle).filter((f) => f !== 'index.html' && !/^assets\/Globe-/.test(f)) // the 3D view (Cesium, 4 MB) is cached once someone opens it.sort();
        const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 10);
        const source = readFileSync(resolve(import.meta.dirname, 'src/sw.js'), 'utf8').replace('__FILES__', JSON.stringify(files)).replace('__VERSION__', version);
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      },
    },
  ],
  base: './',
  build: { outDir: resolve(import.meta.dirname, 'dist'), emptyOutDir: true, target: 'esnext' },
}));
