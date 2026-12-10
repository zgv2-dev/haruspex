# haruspex lib

The UI library shared by haruspex (this repo's app, `src/`) and flog. **Edit it here, in zgv2-dev/haruspex.**
Every push to `main` that touches `lib/` runs `.github/workflows/sync-flog.yml`, which copies this folder into
flog's `web/src/haruspex/`, adds any new `peerDependencies` to flog's web package, type-checks and builds flog,
and pushes the result to flog's `v3` branch. A copy edited inside flog is overwritten by the next sync.

```
styles/base.css         fonts, colour/type tokens (--lime, --ink…), reset, glass. Import first.
styles/primitives.css   .icon-btn, .btn, .tag, .panel, the map surface (Leaflet skin)
styles/viewer.css       log viewer: full-screen frame, file switch, transport, map/state/lanes, globe controls
primitives/Icon.tsx     the thin-line icon set (1.6 on a 24 grid) and the logo
primitives/controls.tsx Button, IconButton, Chip, Segmented, Panel (wrappers over the classes above)
viewer/                 tlog decoder, Nemesis reader, MGRS, and the viewer components:
  components/LogView      the layout for one log or several (map + readout, tabs + value tree, lanes, transport)
  components/ViewerParts  playback clock, streaming reader, value tree, timeline lanes, 2D track map
  components/Globe        3D globe (Cesium, loaded on first use)
  components/TlogSource   a tlog as a LogView source; TlogViewer: one tlog, ready to drop in
```

Import order in an app: `base.css`, `primitives.css`, the app's own CSS, then `viewer.css`.

Rules: nothing in `lib/` imports from outside `lib/` (it is copied as is); app-specific screens stay in their app
(flog keeps its Nemesis viewer, gallery and pages, and imports what it needs from here). The UI rules in flog's
PRODUCT.md apply here too: lime accent, thin icons, no taglines, MGRS only, every UI change through Impeccable.

Cesium needs its static assets served at `CESIUM_BASE_URL` (see each app's `vite.config.ts`) and, under a CSP,
`connect-src https://server.arcgisonline.com`, `worker-src 'self' blob:` and `script-src 'wasm-unsafe-eval'`.
`bun run defs` regenerates `viewer/mavlink-defs.json` from ArduPilot's MAVLink XML.
