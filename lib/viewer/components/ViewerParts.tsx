import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { batch, createEffect, createMemo, createRoot, createSignal, For, Index, on, onCleanup, onMount, Show, type Accessor } from 'solid-js';
import { formatMgrs } from '../mgrs.ts';
import { num, type Obj } from '../nemesis.ts';
import { Icon } from '../../primitives/Icon.tsx';

// What the Nemesis and tlog viewers share: the playback clock, the value tree, the lanes and the track map.

export type ViewerEvent = { at: number; kind: string; detail?: string | null };

export const SPEEDS = [1, 4, 16, 64];
export const LIME = '#c8fa4f';
export const TEAL = '#4fe3d0';
const BASE = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
const REF = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';

export const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
/** the time among n sorted ones (at(i)) after t (dir 1) or before it (-1), by binary search; null when there is none */
export const stepIn = (n: number, at: (i: number) => number, t: number, dir: 1 | -1): number | null => {
  let lo = 0, hi = n;
  // first index with ts[i] > t (dir 1) or >= t (dir -1)
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dir === 1 ? at(mid) <= t : at(mid) < t) lo = mid + 1;
    else hi = mid;
  }
  const i = dir === 1 ? lo : lo - 1;
  return i >= 0 && i < n ? at(i) : null;
};
/** the nearest of several candidates in the step's direction */
export const nearest = (all: (number | null)[], dir: 1 | -1) => {
  const xs = all.filter((x): x is number => x !== null);
  return xs.length ? (dir === 1 ? Math.min(...xs) : Math.max(...xs)) : null;
};
export const elapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const fmt = (v: number | null | undefined, digits: number) => (v == null ? '—' : v.toFixed(digits));

// ---------------------------------------------------------------- playback

export type Playback = {
  t: Accessor<number>;
  seek: (at: number) => void;
  playing: Accessor<boolean>;
  setPlaying: (p: boolean) => void;
  speed: Accessor<number>;
  setSpeed: (s: number) => void;
};

/** The cursor: real time times the speed while playing; space plays, ←/→ step 1 s (Shift 10 s). While a file is still
 *  being read, end is how far it has got. */
export function usePlayback(start: Accessor<number>, end: Accessor<number>): Playback {
  const [t, setT] = createSignal(start());
  const [playing, setPlaying] = createSignal(false);
  const [speed, setSpeed] = createSignal(1);
  const seek = (at: number) => setT(Math.min(end(), Math.max(start(), at)));
  // the first lines can move the start earlier; the cursor stays on it until someone moves it
  let touched = false;
  createEffect(on(start, (s) => !touched && setT(s), { defer: true }));

  let raf = 0;
  let last = 0;
  const tick = (now: number) => {
    if (last) seek(t() + (now - last) * speed());
    last = now;
    if (t() >= end()) setPlaying(false);
    else raf = requestAnimationFrame(tick);
  };
  createEffect(on(playing, (p) => {
    cancelAnimationFrame(raf);
    last = 0;
    if (p) {
      touched = true;
      if (t() >= end()) setT(start());
      raf = requestAnimationFrame(tick);
    }
  }));
  onCleanup(() => cancelAnimationFrame(raf));

  const keys = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      setPlaying(!playing());
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      setPlaying(false);
      seek(t() + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10_000 : 1000));
    }
  };
  window.addEventListener('keydown', keys);
  onCleanup(() => window.removeEventListener('keydown', keys));

  return { t, seek: (at: number) => ((touched = true), seek(at)), playing, setPlaying, speed, setSpeed };
}

// ---------------------------------------------------------------- reading

/** How far the file has got: bytes in, the whole size (0 while unknown), and whether it's all in. */
export type Progress = { read: number; total: number; done: boolean };

/**
 * Fetches a file and hands each piece to feed as it arrives, at most every ~250 ms of work so the page keeps
 * drawing in between. tick() is bumped after each batch; read it in a memo to follow the file as it grows.
 */
export type Load<T> = { value: T; progress: Accessor<Progress>; tick: Accessor<number>; failed: Accessor<boolean> };

// parsed files stay in memory, so reopening one or flipping between a sortie's tlog and its Nemesis recording is instant.
// A read keeps going after its viewer closes, so a half-read file finishes in the background. Oldest go first past the cap.
const loads = new Map<string, Load<unknown> & { dispose: () => void; abort: AbortController }>();
const KEEP = 4;

/** Read `src` once, feeding batches into `make()`'s value as they come; later calls for the same file get the same read. */
export function loadOnce<T>(src: string, size: number, make: () => T, feed: (value: T, bytes: Uint8Array, done: boolean, total: number) => void): Load<T> {
  const have = loads.get(src);
  if (have && !have.failed()) {
    loads.delete(src);
    loads.set(src, have); // most recently opened last
    return have as Load<T>;
  }
  have?.dispose();
  for (const [key, old] of loads) {
    if (loads.size < KEEP) break;
    old.abort.abort();
    old.dispose();
    loads.delete(key);
  }
  const value = make();
  const abort = new AbortController();
  return createRoot((dispose) => {
    const [progress, setProgress] = createSignal<Progress>({ read: 0, total: size, done: false });
    const [tick, setTick] = createSignal(0);
    const [failed, setFailed] = createSignal(false);
    const load = { value, progress, tick, failed, dispose, abort };
    loads.set(src, load);
    const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    (async () => {
      try {
        const res = await fetch(src, { signal: abort.signal });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        const total = Number(res.headers.get('content-length')) || size;
        const reader = res.body.getReader();
        // work per batch grows with what's already in (lanes and track are redrawn whole), so batches space out to
        // keep that work under about a quarter of the time
        let read = 0, pending: Uint8Array[] = [], pendingBytes = 0, flushed = performance.now(), every = 250;
        const flush = (done: boolean) => {
          const all = new Uint8Array(pendingBytes);
          let o = 0;
          for (const p of pending) all.set(p, o), (o += p.length);
          pending = [];
          pendingBytes = 0;
          const began = performance.now();
          // one batch: the viewer must never see the new progress without the bytes (a file read in a single go would
          // look done and empty) nor the bytes without the progress (its first frame would draw as if the file were all in)
          batch(() => {
            setProgress({ read, total, done });
            feed(value, all, done, total);
            setTick((n) => n + 1);
          });
          flushed = performance.now();
          every = Math.max(250, (flushed - began) * 4);
        };
        for (;;) {
          const { done, value: chunk } = await reader.read();
          if (chunk) pending.push(chunk), (pendingBytes += chunk.length), (read += chunk.length);
          if (done) {
            flush(true);
            break;
          }
          if (performance.now() - flushed > every) {
            flush(false);
            await frame();
          }
        }
      } catch {
        if (!abort.signal.aborted) setFailed(true);
        if (loads.get(src) === load) loads.delete(src);
      }
    })();
    return load;
  });
}

export const megabytes = (b: number) => (b / 1_048_576).toFixed(1);

/** Where the timeline should end while the file is still coming: what's read so far, stretched by the bytes still to come. */
export const estimateEnd = (start: number, end: number, p: Progress) =>
  p.done || !p.total || p.read <= 0 ? end : start + (end - start) * Math.max(1, p.total / p.read);

// ---------------------------------------------------------------- value tree

export type Row = { path: string; key: string; depth: number; kind: 'map' | 'leaf' | 'mgrs'; value?: unknown; size?: number };

const LAT = /^(.*?)(lat|latitude)$/i;
const partner = (k: string) => k.replace(/latitude$/i, (m) => (m[0] === 'L' ? 'Longitude' : 'longitude')).replace(/lat$/i, (m) => (m[0] === 'L' ? 'Lon' : 'lon'));
const isLatLon = (k: string) => /(lat|lon|lng|latitude|longitude)$/i.test(k);
export const escapeKey = (k: string) => k.replaceAll('~', '~0').replaceAll('/', '~1');

/**
 * The value as rows. Positions never show as degrees: a lat/lon pair folds into one MGRS row, and a lone
 * lat or lon is left out.
 */
export const rows = (v: Obj, open: Set<string>, filter: string, prefix = '', depth = 0, out: Row[] = [], sort = true): Row[] => {
  const entries = Object.entries(v);
  if (sort) entries.sort(([a], [b]) => a.localeCompare(b));
  const keys = new Set(entries.map(([k]) => k));
  const folded = new Set<string>();
  for (const [k, x] of entries) {
    if (folded.has(k)) continue;
    const path = `${prefix}/${escapeKey(k)}`;
    const m = k.match(LAT);
    if (m && (typeof x === 'number' || x === null) && keys.has(partner(k))) {
      folded.add(partner(k));
      const lon = num(v[partner(k)]);
      const base = m[1]!.replace(/[_\s]+$/, '');
      if (filter && !`${path} ${base} mgrs`.toLowerCase().includes(filter)) continue;
      out.push({ path, key: base ? `${base} MGRS` : 'MGRS', depth, kind: 'mgrs', value: !x && !lon ? null : formatMgrs(num(x), lon) });
      continue;
    }
    if ((typeof x === 'number' || x === null) && isLatLon(k)) continue;
    if (x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length) {
      const inner = rows(x as Obj, open, filter, path, depth + 1, [], sort);
      if (filter && !inner.length && !path.toLowerCase().includes(filter)) continue;
      out.push({ path, key: k, depth, kind: 'map', size: Object.keys(x).length });
      if (open.has(path) || (filter && inner.length)) out.push(...inner);
      continue;
    }
    if (filter && !path.toLowerCase().includes(filter)) continue;
    out.push({ path, key: k, depth, kind: 'leaf', value: x });
  }
  return out;
};

export const leafText = (x: unknown) => {
  if (typeof x === 'number') return Number.isInteger(x) ? String(x) : String(Math.round(x * 1000) / 1000);
  if (typeof x === 'string') return x;
  return JSON.stringify(x) ?? '';
};

/** Rows of a value at the cursor; lime = changed in the last second, + pins a number to the timeline. */
export function StateTree(props: {
  rows: Row[];
  recent: Set<string>;
  open: (path: string) => boolean;
  onToggle: (path: string) => void;
  pinned: (path: string) => boolean;
  onPin: (row: Row) => void;
  /** the value as text, when it reads better than the bare number (an enum name, a unit) */
  display?: (row: Row) => string | undefined;
  empty?: string;
}) {
  const text = (row: Row) => (row.value == null ? '—' : (props.display?.(row) ?? leafText(row.value)));
  return (
    <div class="nv-tree mono">
      <Index each={props.rows} fallback={<div class="nv-empty">{props.empty ?? 'Nothing yet at this moment'}</div>}>
        {(row) => (
          <div class="nv-row" classList={{ branch: row().kind === 'map', hot: props.recent.has(row().path), pinned: props.pinned(row().path) }} style={{ '--d': row().depth }}>
            <Show
              when={row().kind === 'map'}
              fallback={
                <>
                  <span class="k">{row().key}</span>
                  <span class="v" title={text(row())}>{text(row())}</span>
                  <Show when={row().kind === 'leaf' && typeof row().value === 'number'}>
                    <button class="nv-pin" aria-label={props.pinned(row().path) ? 'Remove from the timeline' : 'Add to the timeline'} title={props.pinned(row().path) ? 'Remove from the timeline' : 'Add to the timeline'} onClick={() => props.onPin(row())}>
                      <Icon name={props.pinned(row().path) ? 'check' : 'plus'} />
                    </button>
                  </Show>
                </>
              }
            >
              <button class="k fold" classList={{ open: props.open(row().path) }} onClick={() => props.onToggle(row().path)}>
                <Icon name="chevron" />
                {row().key}
              </button>
              <span class="v dim">{row().size}</span>
            </Show>
          </div>
        )}
      </Index>
    </div>
  );
}

// ---------------------------------------------------------------- lanes

export const valueAt = (pts: [number, number | null][], t: number) => {
  let lo = 0, hi = pts.length - 1, v: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid]![0] <= t) (v = pts[mid]![1]), (lo = mid + 1);
    else hi = mid - 1;
  }
  return v;
};

/** the series as one SVG path over a 1000 x 100 box; a null breaks the line. Long series keep each pixel's low and high. */
export const pathOf = (all: [number, number | null][], start: number, span: number, window = false) => {
  // zoomed in: only what's in view (plus a point either side, so lines run to the edges), scaled to its own range
  let pts = all;
  if (window) {
    let a = 0, b = all.length;
    while (a < b) { const m = (a + b) >> 1; all[m]![0] < start ? (a = m + 1) : (b = m); }
    let z = a;
    while (z < all.length && all[z]![0] <= start + span) z++;
    pts = all.slice(Math.max(0, a - 1), Math.min(all.length, z + 1));
  }
  let min = Infinity, max = -Infinity;
  for (const [, v] of pts) if (v != null) (min = Math.min(min, v)), (max = Math.max(max, v));
  if (min === Infinity) return { d: '', min: 0, max: 0 };
  if (max - min < 1e-9) (min -= 1), (max += 1);
  const y = (v: number) => (96 - ((v - min) / (max - min)) * 92).toFixed(1);
  let d = '', pen = false, col = -1, lo = 0, hi = 0, first = 0, lastV = 0;
  const flush = () => {
    if (col < 0) return;
    const x = (col / 2).toFixed(1);
    d += `${pen ? 'L' : 'M'}${x} ${y(first)}`;
    if (hi !== lo) d += `L${x} ${y(lo)}L${x} ${y(hi)}`;
    d += `L${x} ${y(lastV)}`;
    pen = true;
  };
  for (const [t, v] of pts) {
    if (v == null) {
      flush();
      col = -1;
      pen = false;
      continue;
    }
    // two columns per unit of the 1000-wide box is finer than any screen draws it
    const c = Math.round(((t - start) / span) * 2000);
    if (c !== col) {
      flush();
      col = c;
      lo = hi = first = v;
    }
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
    lastV = v;
  }
  flush();
  return { d, min, max };
};

export type LaneView = { label: string; unit: string; digits: number; color: string; pts: [number, number | null][]; d: string; min: number; max: number; title: string };

/**
 * Lane colours: eight hues stepped for flog's dark ground, checked for colour-blind separation (worst neighbour
 * ΔE 10.1) and 3:1 against the panel. Lime stays the cursor's, so it isn't one of them. A lane keeps its colour
 * (saved with it), whatever is pinned or removed around it.
 */
export const LINE_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];

/** gives lanes saved before lanes had colours one each, in the fixed order */
export const withColors = <T extends { color?: string }>(lanes: T[]): (T & { color: string })[] =>
  lanes.map((l, i) => ({ ...l, color: l.color ?? LINE_COLORS[i % LINE_COLORS.length]! }));

/** the first colour no lane has yet */
export const nextColor = (lanes: { color?: string }[]) =>
  LINE_COLORS.find((c) => !lanes.some((l) => l.color === c)) ?? LINE_COLORS[lanes.length % LINE_COLORS.length]!;

/** The lane's colour as a short line next to its name; it opens the eight colours and a custom one. */
const COLOR_NAMES = ['Blue', 'Orange', 'Teal', 'Amber', 'Pink', 'Green', 'Violet', 'Red'];

function ColorPick(props: { color: string; label: string; onPick: (c: string) => void }) {
  const [open, setOpen] = createSignal(false);
  let box!: HTMLSpanElement;
  let swatch!: HTMLButtonElement;
  const same = (c: string) => c.toLowerCase() === props.color.toLowerCase();
  const close = (refocus = true) => (setOpen(false), refocus && swatch.focus());
  const away = (e: PointerEvent) => !box.contains(e.target as Node) && close(false);
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') return e.stopPropagation(), close();
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const all = [...box.querySelectorAll<HTMLElement>('.nv-chip:not(.custom), .nv-chip input')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]?.focus();
  };
  const leave = (e: FocusEvent) => !box.contains(e.relatedTarget as Node) && setOpen(false);
  createEffect(on(open, (o) => {
    if (o) {
      document.addEventListener('pointerdown', away, true);
      box.addEventListener('keydown', keys);
      box.addEventListener('focusout', leave);
      queueMicrotask(() => (box.querySelector<HTMLElement>('.nv-chip.on:not(.custom)') ?? box.querySelector<HTMLElement>('.nv-chip'))?.focus());
    } else {
      document.removeEventListener('pointerdown', away, true);
      box.removeEventListener('keydown', keys);
      box.removeEventListener('focusout', leave);
    }
  }));
  onCleanup(() => document.removeEventListener('pointerdown', away, true));
  return (
    <span class="nv-color" ref={box}>
      <button ref={swatch} class="nv-swatch" style={{ '--c': props.color }} aria-label={`Colour of ${props.label}`} aria-haspopup="true" aria-expanded={open()} title="Line colour" onClick={() => setOpen(!open())} />
      <Show when={open()}>
        <span class="nv-colors" role="group" aria-label={`Colour of ${props.label}`}>
          <For each={LINE_COLORS}>
            {(c, i) => (
              <button class="nv-chip" classList={{ on: same(c) }} style={{ '--c': c }} aria-label={COLOR_NAMES[i()]} title={COLOR_NAMES[i()]} aria-pressed={same(c)} onClick={() => (props.onPick(c), close())} />
            )}
          </For>
          <label class="nv-chip custom" classList={{ on: !LINE_COLORS.some(same) }} title="Any colour">
            <input type="color" value={props.color} aria-label="Any colour" onInput={(e) => props.onPick(e.currentTarget.value)} />
          </label>
        </span>
      </Show>
    </span>
  );
}

const LABEL_KEY = 'flog.viewer.labelWidth';
const ZOOM_MIN_MS = 5000;
const LONG_PRESS_MS = 500;
const TOUCH_SLOP = 8;
const LABEL_W = 190, LABEL_MIN = 140, LABEL_MAX = 480;
const LABEL_W_NARROW = 158, LABEL_MIN_NARROW = 110;

const eventTone = (e: ViewerEvent) =>
  e.kind === 'gap' || e.kind === 'log_end' || /lost/i.test(e.detail ?? '') ? 'bad' : e.kind === 'mode' ? 'mode' : '';
const eventText = (e: ViewerEvent) => (e.kind === 'mode' ? e.detail ?? 'Mode' : e.detail ?? e.kind);

/** Flight events, the pinned lanes, the cursor across them, and the transport under them. */
export function Timeline(props: {
  start: number;
  end: number;
  pb: Playback;
  lanes: LaneView[];
  onUnpin: (i: number) => void;
  onColor: (i: number, color: string) => void;
  events: ViewerEvent[];
  /** while the file is being read: the moment it has got to, and how far in bytes */
  frontier?: number;
  progress?: Progress;
  /** the next or previous moment any of the logs holds data */
  onStep?: (dir: 1 | -1) => number | null;
}) {
  const pb = props.pb;
  // frame step: to the next packet or line, so nothing between two skips is passed over. , and . like a video player
  const stepData = (dir: 1 | -1) => {
    pb.setPlaying(false);
    const at = props.onStep?.(dir);
    if (at != null) pb.seek(at);
  };
  onMount(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ',' || e.key === '.') {
        e.preventDefault();
        stepData(e.key === ',' ? -1 : 1);
      }
    };
    window.addEventListener('keydown', keys);
    onCleanup(() => window.removeEventListener('keydown', keys));
  });
  const span = () => Math.max(1, props.end - props.start);
  // zoom: the part of the flight in view; null is all of it
  const [view, setView] = createSignal<{ from: number; to: number } | null>(null);
  const vFrom = () => view()?.from ?? props.start;
  const vSpan = () => (view() ? view()!.to - view()!.from : span());
  const zoomTo = (from: number, to: number) => {
    const full = span();
    let w = Math.min(full, Math.max(ZOOM_MIN_MS, to - from));
    if (w >= full * 0.999) return setView(null);
    from = Math.min(Math.max(from, props.start), props.start + full - w);
    setView({ from, to: from + w });
  };
  /** zoom by `k` (<1 in) keeping the moment under `at` where it is */
  const zoomAt = (at: number, k: number) => {
    const f = (at - vFrom()) / vSpan();
    const w = vSpan() * k;
    zoomTo(at - f * w, at - f * w + w);
  };
  const pan = (ms: number) => view() && zoomTo(vFrom() + ms, vFrom() + ms + vSpan());
  const pct = (at: number) => ((at - vFrom()) / vSpan()) * 100;
  const shown = createMemo(() => {
    const v = view();
    return v ? props.lanes.map((l) => ({ ...l, d: pathOf(l.pts, v.from, v.to - v.from, true).d })) : props.lanes;
  });
  // playing past the edge of the view carries the view along
  createEffect(() => {
    const v = view(), t = pb.t();
    if (v && pb.playing() && (t > v.to || t < v.from)) zoomTo(t - (v.to - v.from) * 0.1, t + (v.to - v.from) * 0.9);
  });
  const reading = () => !!props.progress && !props.progress.done;
  // the reading frontier: as far as every drawn lane has got, so no lane shows an empty stretch inside the read part
  const frontier = () => {
    let f = props.frontier ?? props.start;
    for (const l of props.lanes) {
      const last = l.pts.at(-1)?.[0];
      if (last != null && last < f) f = last;
    }
    return f;
  };
  const events = () => props.events.filter((e) => e.at >= props.start && e.at <= props.end);
  const lastEvent = () => events().findLast((e) => e.at <= pb.t());

  let lanesEl!: HTMLDivElement;
  // the names column is as wide as the user drags it, so long names and values can be read in full
  // phones keep their own width: the column there starts narrower and can't take as much of the screen
  const narrow = window.matchMedia('(max-width: 720px)').matches;
  const labelKey = narrow ? `${LABEL_KEY}.narrow` : LABEL_KEY;
  const [labelW, setLabelW] = createSignal(Number(localStorage.getItem(labelKey)) || (narrow ? LABEL_W_NARROW : LABEL_W));
  const labelMin = narrow ? LABEL_MIN_NARROW : LABEL_MIN;
  const labelMax = () => Math.min(LABEL_MAX, window.innerWidth * 0.7);
  const sizeLabel = (w: number) => {
    const v = Math.round(Math.min(labelMax(), Math.max(labelMin, w)));
    setLabelW(v);
    localStorage.setItem(labelKey, String(v));
  };
  const resize = (e: PointerEvent) => sizeLabel(e.clientX - lanesEl.getBoundingClientRect().left);
  const chartBox = () => (lanesEl.querySelector('.nv-chart') as HTMLElement | null)?.getBoundingClientRect();
  const timeAtX = (x: number) => {
    const r = chartBox();
    return r ? vFrom() + ((x - r.left) / r.width) * vSpan() : vFrom();
  };
  const scrub = (e: PointerEvent) => pb.seek(timeAtX(e.clientX));
  // the names column, gaps between the names included, never moves the cursor
  const onNames = (x: number) => {
    const r = chartBox();
    return !!r && x < r.left;
  };
  // a lane's own menu: long tap on its name (right-click on a desktop)
  const [menuFor, setMenuFor] = createSignal<number | null>(null);
  let press: ReturnType<typeof setTimeout> | undefined;
  createEffect(on(menuFor, (m) => {
    if (m === null) return;
    const away = (e: Event) => !(e.target as HTMLElement).closest('.nv-menu') && setMenuFor(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setMenuFor(null));
    setTimeout(() => document.addEventListener('pointerdown', away, true));
    document.addEventListener('keydown', esc, true);
    onCleanup(() => (document.removeEventListener('pointerdown', away, true), document.removeEventListener('keydown', esc, true)));
  }));
  let scrollEl!: HTMLDivElement;
  let drag: { x: number; from: number } | null = null;

  // pinch (Ctrl/⌘ + wheel, trackpad pinch) zooms where the pointer is; sideways or Shift + wheel pans
  onMount(() => {
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.nv-label, .nv-colors')) return;
      const r = chartBox();
      if (!r) return;
      const px = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomAt(timeAtX(e.clientX), Math.exp(e.deltaY * px * 0.01));
      } else if (view() && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
        e.preventDefault();
        pan(((e.shiftKey ? e.deltaY || e.deltaX : e.deltaX) * px / r.width) * vSpan());
      }
    };
    lanesEl.addEventListener('wheel', wheel, { passive: false });
    onCleanup(() => lanesEl.removeEventListener('wheel', wheel));
  });

  // touch: one finger scrubs, two fingers pinch to zoom and drag to pan
  const touches = new Map<number, number>();
  let pinch: { d: number; mid: number; from: number; w: number } | null = null;
  let touch: { x: number; y: number; sideways: boolean } | null = null;
  let scrubbing = false;
  const spread = () => {
    const xs = [...touches.values()];
    return { d: Math.max(8, Math.abs(xs[0]! - xs[1]!)), mid: (xs[0]! + xs[1]!) / 2 };
  };

  return (
    <div class="nv-time" style={{ '--label-w': `${labelW()}px` }}>
      <div
        class="nv-lanes"
        classList={{ reading: reading() }}
        style={{ '--read': `${reading() ? Math.max(0, Math.min(100, pct(frontier()))) : 100}%` }}
        ref={lanesEl}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button, input, .nv-colors, .nv-resize, .nv-label') || onNames(e.clientX)) return;
          pb.setPlaying(false);
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          if (e.pointerType === 'touch') {
            touches.set(e.pointerId, e.clientX);
            if (touches.size === 2) {
              const r = chartBox();
              const { d, mid } = spread();
              pinch = r ? { d, mid: timeAtX(mid), from: vFrom(), w: vSpan() } : null;
              return;
            }
            // a finger only moves the cursor once it goes sideways (or lifts without moving); up and down scrolls the page
            touch = { x: e.clientX, y: e.clientY, sideways: false };
            return;
          }
          scrubbing = true;
          scrub(e);
        }}
        onPointerMove={(e) => {
          if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
            touches.set(e.pointerId, e.clientX);
            if (pinch && touches.size === 2) {
              const r = chartBox();
              if (!r) return;
              const { d, mid } = spread();
              const w = pinch.w * (pinch.d / d);
              const f = (mid - r.left) / r.width;
              zoomTo(pinch.mid - f * w, pinch.mid - f * w + w);
              return;
            }
            if (!pinch && touch) {
              if (!touch.sideways && Math.abs(e.clientX - touch.x) > TOUCH_SLOP && Math.abs(e.clientX - touch.x) > Math.abs(e.clientY - touch.y)) touch.sideways = true;
              if (touch.sideways) scrub(e);
            }
            return;
          }
          // only a drag that started on the charts moves the cursor (dragging the names divider bubbles up here too)
          if (scrubbing && e.buttons & 1) scrub(e);
        }}
        onPointerUp={(e) => {
          scrubbing = false;
          if (e.pointerType === 'touch' && touch && !pinch && !touch.sideways && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) <= TOUCH_SLOP && !(e.target as HTMLElement).closest('.nv-label, .nv-resize, button, input, .nv-colors, .nv-menu')) scrub(e);
          touches.delete(e.pointerId);
          if (!touches.size) (pinch = null), (touch = null);
        }}
        onPointerCancel={(e) => {
          touches.delete(e.pointerId);
          if (!touches.size) (pinch = null), (touch = null);
        }}
        onDblClick={(e) => !(e.target as HTMLElement).closest('.nv-label, .nv-resize, button') && view() && setView(null)}
      >
        <div
          class="nv-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Names column width"
          aria-valuemin={labelMin}
          aria-valuemax={Math.round(labelMax())}
          aria-valuenow={labelW()}
          tabindex="0"
          title="Drag to resize, double-click to reset"
          onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), e.currentTarget.classList.add('on'))}
          onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && resize(e)}
          onPointerUp={(e) => e.currentTarget.classList.remove('on')}
          onDblClick={() => sizeLabel(narrow ? LABEL_W_NARROW : LABEL_W)}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            e.stopPropagation();
            sizeLabel(labelW() + (e.key === 'ArrowRight' ? 16 : -16));
          }}
        />
        <div class="nv-lane nv-events">
          <span class="nv-label">Events</span>
          <div class="nv-chart">
            <For each={events()}>
              {(e) => <i class="nv-ev" classList={{ [`ev-${eventTone(e)}`]: !!eventTone(e) }} style={{ left: `${pct(e.at)}%` }} title={`${clock(e.at)} ${eventText(e)}`} />}
            </For>
          </div>
        </div>
        <For each={shown()}>
          {(d, i) => (
            <div class="nv-lane">
              <span
                class="nv-label"
                onContextMenu={(e) => {
                  if ((e.target as HTMLElement).closest('.nv-color')) return;
                  e.preventDefault();
                  setMenuFor(i());
                }}
                onPointerDown={(e) => {
                  if (e.pointerType !== 'touch' || (e.target as HTMLElement).closest('.nv-color, .nv-menu')) return;
                  clearTimeout(press);
                  press = setTimeout(() => setMenuFor(i()), LONG_PRESS_MS);
                }}
                onPointerUp={() => clearTimeout(press)}
                onPointerCancel={() => clearTimeout(press)}
                onPointerLeave={() => clearTimeout(press)}
              >
                <Show when={menuFor() === i()}>
                  <span class="nv-menu" role="menu" ref={(el) => queueMicrotask(() => el.querySelector('button')?.focus())}>
                    <button role="menuitem" onClick={() => (setMenuFor(null), props.onUnpin(i()))}>
                      <Icon name="trash" />
                      Remove
                    </button>
                  </span>
                </Show>
                <ColorPick color={d.color} label={d.label} onPick={(c) => props.onColor(i(), c)} />
                <span class="name" title={d.label}>{d.label}</span>
                <b class="mono">{fmt(valueAt(d.pts, pb.t()), d.digits)}</b>
                <span class="unit">{d.unit}</span>
                <button class="nv-unpin" aria-label={`Remove ${d.label}`} title="Remove from the timeline" onClick={() => props.onUnpin(i())}>
                  <Icon name="x" />
                </button>
              </span>
              <div class="nv-chart" title={`${d.title}  ${fmt(d.min, d.digits)} – ${fmt(d.max, d.digits)}`}>
                <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
                  <path d={d.d} style={{ stroke: d.color }} />
                </svg>
              </div>
            </div>
          )}
        </For>
        <Show when={reading()}>
          {/* what hasn't been read yet: covered, and uncovered as the reading moves on */}
          <div class="nv-cursor-row nv-unread-row" aria-hidden="true">
            <span />
            <div class="nv-cursor-box">
              <i class="nv-unread" style={{ left: `${Math.max(0, Math.min(100, pct(frontier())))}%` }} />
            </div>
          </div>
        </Show>
        <div class="nv-cursor-row">
          <span />
          <div class="nv-cursor-box">
            <i class="nv-cursor" style={{ left: `${pct(pb.t())}%`, display: pct(pb.t()) < 0 || pct(pb.t()) > 100 ? 'none' : undefined }} />
          </div>
        </div>
      </div>

      <Show when={view()}>
        {/* where the zoomed view sits in the whole flight: drag the thumb to move it, click the track to jump */}
        <div class="nv-scroll-row">
          <span />
          <div
            class="nv-scroll"
            ref={scrollEl}
            onPointerDown={(e) => {
              const r = scrollEl.getBoundingClientRect();
              const at = props.start + ((e.clientX - r.left) / r.width) * span();
              if (!(e.target as HTMLElement).closest('.nv-thumb')) zoomTo(at - vSpan() / 2, at + vSpan() / 2);
              e.currentTarget.setPointerCapture(e.pointerId);
              drag = { x: e.clientX, from: vFrom() };
            }}
            onPointerMove={(e) => {
              if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const from = drag.from + ((e.clientX - drag.x) / scrollEl.getBoundingClientRect().width) * span();
              zoomTo(from, from + vSpan());
            }}
            onPointerUp={() => (drag = null)}
          >
            <i class="nv-thumb" style={{ left: `${((vFrom() - props.start) / span()) * 100}%`, width: `${(vSpan() / span()) * 100}%` }} />
            <i class="nv-scroll-cursor" style={{ left: `${((pb.t() - props.start) / span()) * 100}%` }} />
          </div>
        </div>
      </Show>

      <div class="nv-bar">
        <div class="player-keys">
          <button class="icon-btn ghost" aria-label="Back 10 s" title="Back 10 s (Shift ←)" onClick={() => pb.seek(pb.t() - 10_000)}>
            <Icon name="frame-back" />
          </button>
          <Show when={props.onStep}>
            <button class="icon-btn ghost nv-step back" aria-label="Previous data" title="Previous data (,)" onClick={() => stepData(-1)}>
              <Icon name="chevron" />
            </button>
          </Show>
          <button class="icon-btn player-play" aria-label={pb.playing() ? 'Pause' : 'Play'} title={pb.playing() ? 'Pause (space)' : 'Play (space)'} onClick={() => pb.setPlaying(!pb.playing())}>
            <Icon name={pb.playing() ? 'pause' : 'play'} />
          </button>
          <Show when={props.onStep}>
            <button class="icon-btn ghost nv-step" aria-label="Next data" title="Next data (.)" onClick={() => stepData(1)}>
              <Icon name="chevron" />
            </button>
          </Show>
          <button class="icon-btn ghost" aria-label="Forward 10 s" title="Forward 10 s (Shift →)" onClick={() => pb.seek(pb.t() + 10_000)}>
            <Icon name="frame-next" />
          </button>
        </div>
        <span class="player-time now">
          {clock(pb.t())}
          {/* paused, the milliseconds show, so a frame step is seen to move */}
          <Show when={!pb.playing()}>
            <span class="nv-ms">.{String(Math.floor(pb.t()) % 1000).padStart(3, '0')}</span>
          </Show>
        </span>
        <span class="player-time" title={reading() ? 'Estimated from how much of the file is read' : undefined}>
          {elapsed(pb.t() - props.start)} / {reading() ? '≈' : ''}{elapsed(span())}
        </span>
        <span class="nv-last">
          <Show when={reading()}>
            {/* screen readers hear "Reading" once; the byte count changing four times a second stays quiet */}
            <span class="nv-reading" role="status">
              Reading <span class="mono" aria-hidden="true">{megabytes(props.progress!.read)}{props.progress!.total ? ` of ${megabytes(props.progress!.total)}` : ''} MB</span>
            </span>
          </Show>
          <Show when={(!props.progress || props.progress.done) && lastEvent()}>
            {(e) => (
              <>
                <span class="mono dim">{clock(e().at)}</span> <span classList={{ bad: eventTone(e()) === 'bad' }}>{eventText(e())}</span>
              </>
            )}
          </Show>
        </span>
        <Show when={view()}>
          <button class="btn sm ghost nv-zoom" title="Show the whole flight (double-click the chart)" onClick={() => setView(null)}>
            <span class="mono">{(span() / vSpan()).toFixed(1)}×</span>
            <Icon name="x" />
          </button>
        </Show>
        <button class="btn sm ghost player-speed" aria-label="Playback speed" onClick={() => pb.setSpeed(SPEEDS[(SPEEDS.indexOf(pb.speed()) + 1) % SPEEDS.length]!)}>
          {pb.speed()}×
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- track map

/** dim: a stretch the source itself didn't trust (no GPS fix), drawn dashed */
/** alt: metres above home, when the log has it (the 3D view lifts the track by it) */
export type TrackPt = { at: number; lat: number; lon: number; alt?: number; sigma?: number | null; dim?: boolean };

/** One track: all of it faint, flown-so-far bright, the cursor's dot (with its 1-sigma ring when the track has one).
 *  While the file is still being read the track grows, and a ring pulses where the reading has got to. */
export function TrackMap(props: { pts: TrackPt[]; t: number; color: string; dot: string; sky?: TrackPt[]; padTop?: number; reading?: boolean }) {
  let el!: HTMLDivElement;
  let map: L.Map | undefined;
  let layer: L.LayerGroup | undefined;
  let ring: L.Circle | undefined;
  let dot: L.CircleMarker | undefined;
  let head: L.Marker | undefined;
  let ll: L.LatLngTuple[] = [];
  let all: L.LatLngTuple[] = [];
  let runs: { from: number; to: number; dim: boolean; done?: L.Polyline }[] = [];
  let observer: ResizeObserver | undefined;
  // the whole track in view as it grows and whenever the box changes size, until the user moves the map themselves
  let moved = false;
  let shown = -2;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fit = (animate: boolean) => {
    if (!map || moved || !all.length || el.clientWidth <= 0 || el.clientHeight <= 0) return;
    // while a file is read the view only steps out when the track runs past it, never every batch
    if (animate && map.getBounds().pad(-0.08).contains(L.latLngBounds(all))) return;
    animate &&= !still;
    map.fitBounds(L.latLngBounds(all), { paddingTopLeft: [36, props.padTop ?? 36], paddingBottomRight: [36, 36], maxZoom: 16, animate, duration: 0.6 });
  };

  onMount(() => {
    // whole zoom levels only: at fractional ones tiles overlap by a hair and the dark filter turns each seam into a bright line
    map = L.map(el, { zoomControl: false, preferCanvas: true });
    L.control.zoom({ position: 'topright' }).addTo(map);
    L.tileLayer(BASE, { attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors', maxZoom: 19 }).addTo(map);
    L.tileLayer(REF, { maxZoom: 19, opacity: 0.85 }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
    map.attributionControl.setPrefix(false);
    layer = L.layerGroup().addTo(map);
    map.setView([49.0, 31.5], 6);
    map.on('dragstart', () => (moved = true));
    el.addEventListener('wheel', () => (moved = true), { passive: true });
    observer = new ResizeObserver(() => {
      map?.invalidateSize();
      fit(false);
    });
    observer.observe(el);
  });

  // (re)draw whenever the points change: once for a whole file, every batch while one is being read
  createEffect(() => {
    const pts = props.pts, sky = (props.sky ?? []).map((p) => [p.lat, p.lon] as L.LatLngTuple), reading = !!props.reading;
    if (!map || !layer) return;
    const first = !all.length;
    layer.clearLayers();
    ll = pts.map((p) => [p.lat, p.lon] as L.LatLngTuple);
    all = [...ll, ...sky];
    runs = [];
    pts.forEach((p, i) => {
      const r = runs.at(-1);
      if (r && r.dim === !!p.dim) r.to = i;
      else runs.push({ from: r ? r.to : i, to: i, dim: !!p.dim });
    });
    if (sky.length) L.polyline(sky, { color: TEAL, weight: 1.4, opacity: 0.55, dashArray: '3 5', lineCap: 'round', interactive: false }).addTo(layer);
    for (const r of runs) {
      const line = ll.slice(r.from, r.to + 1);
      const dash = r.dim ? '2 6' : undefined;
      L.polyline(line, { color: r.dim ? '#e6ebe0' : props.color, weight: 1.4, opacity: r.dim ? 0.22 : 0.28, dashArray: dash, lineCap: 'round', interactive: false }).addTo(layer);
      r.done = L.polyline([], { color: r.dim ? '#e6ebe0' : props.color, weight: 1.8, opacity: r.dim ? 0.7 : 0.95, dashArray: dash, lineCap: 'round', interactive: false }).addTo(layer);
    }
    ring = dot = head = undefined;
    if (ll.length) {
      if (pts.some((p) => p.sigma != null))
        ring = L.circle(ll[0]!, { radius: 0, color: LIME, weight: 1, opacity: 0.6, fillColor: LIME, fillOpacity: 0.08, interactive: false }).addTo(layer);
      dot = L.circleMarker(ll[0]!, { radius: 4.5, color: '#070908', weight: 2, fillColor: props.dot, fillOpacity: 1 }).addTo(layer);
      if (reading) head = L.marker(ll.at(-1)!, { icon: L.divIcon({ className: 'nv-head', iconSize: [18, 18] }), interactive: false, keyboard: false }).addTo(layer);
    }
    shown = -2;
    place(props.t);
    fit(!first);
  });

  const place = (t: number) => {
    if (!dot || !ll.length) return;
    const pts = props.pts;
    let lo = 0, hi = pts.length - 1, i = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid]!.at <= t) (i = mid), (lo = mid + 1);
      else hi = mid - 1;
    }
    i = Math.max(0, i);
    if (i === shown) return;
    shown = i;
    for (const r of runs) r.done!.setLatLngs(i < r.from ? [] : ll.slice(r.from, Math.min(i, r.to) + 1));
    ring?.setLatLng(ll[i]!).setRadius(pts[i]!.sigma ?? 0);
    dot.setLatLng(ll[i]!);
  };
  createEffect(() => place(props.t));

  onCleanup(() => {
    observer?.disconnect();
    map?.remove();
  });
  return <div ref={el} class="map nv-map" />;
}
