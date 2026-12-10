# haruspex

A tlog viewer that runs entirely in the browser: open or drop a `.tlog` file and it is read on your machine, never uploaded. Installable as a PWA (opens `.tlog` files from the file manager on Chrome/Edge desktop); map tiles you have viewed are cached for offline replays.

```sh
bun install
bun run dev      # http://localhost:5173
bun run build    # static site in dist/
bun run defs     # regenerate lib/viewer/mavlink-defs.json from ArduPilot's MAVLink XML
```

Vercel: framework preset Vite, build `bun run build` (or `npm run build`), output `dist`.

`lib/` is the UI library (tokens, primitives, the log viewer) that flog uses too: every push to `main` that touches it is synced into flog by `.github/workflows/sync-flog.yml` (see `lib/README.md`). `src/` is the haruspex app around it.
