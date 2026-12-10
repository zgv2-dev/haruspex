// A sortie's nemesis.jsonl in the browser: what the Nemesis plugin published, changes only (see the flog
// plugin's nemesis.luau). A slice's first line is its whole value ({t, s, v}), later lines the leaves that
// changed ({t, s, set, del}), and {t, s, state} says it went quiet or came back.

export type Line = { t: number; s: string; v?: unknown; set?: Record<string, unknown>; del?: string[]; state?: string };
export type Obj = Record<string, unknown>;

export const SLICES = ['track', 'osd', 'battery', 'link', 'comm', 'feed', 'dash', 'health', 'vehicle'] as const;

const SNAP_EVERY = 256;

const keys = (path: string) => path.split('/').slice(1).map((k) => k.replaceAll('~1', '/').replaceAll('~0', '~'));

const setPath = (root: Obj, path: string, value: unknown) => {
  const ks = keys(path);
  let at = root;
  for (const k of ks.slice(0, -1)) {
    const next = at[k];
    at = (at[k] = next && typeof next === 'object' && !Array.isArray(next) ? next : {}) as Obj;
  }
  const last = ks.at(-1);
  if (last !== undefined) at[last] = value;
};

const delPath = (root: Obj, path: string) => {
  const ks = keys(path);
  let at: unknown = root;
  for (const k of ks.slice(0, -1)) at = (at as Obj | undefined)?.[k];
  const last = ks.at(-1);
  if (at && typeof at === 'object' && last !== undefined) delete (at as Obj)[last];
};

export const getPath = (root: unknown, path: string): unknown => {
  let at = root;
  for (const k of keys(path)) at = at && typeof at === 'object' ? (at as Obj)[k] : undefined;
  return at;
};

const apply = (value: Obj | null, l: Line): Obj | null => {
  if (l.v !== undefined) return (l.v && typeof l.v === 'object' ? structuredClone(l.v) : {}) as Obj;
  if (!value) return value;
  for (const [p, x] of Object.entries(l.set ?? {})) setPath(value, p, x);
  for (const p of l.del ?? []) delPath(value, p);
  return value;
};

/** One slice: its lines in time order, a whole value every few hundred lines so any moment rebuilds fast. */
export class Slice {
  lines: Line[] = [];
  states: { t: number; state: string }[] = [];
  private snaps: { i: number; v: Obj | null }[] = [];
  private running: Obj | null = null;
  private indexed = 0;

  /** takes in the lines added since the last call, so a file being read can be looked at already */
  index() {
    for (let i = this.indexed; i < this.lines.length; i++) {
      this.running = apply(this.running, this.lines[i]!);
      if (i % SNAP_EVERY === 0) this.snaps.push({ i, v: this.running && structuredClone(this.running) });
    }
    this.indexed = this.lines.length;
  }

  /** index of the last line at or before t, -1 when none */
  at(t: number) {
    let lo = 0, hi = this.lines.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.lines[mid]!.t <= t) (found = mid), (lo = mid + 1);
      else hi = mid - 1;
    }
    return found;
  }

  /** the value as it was at t */
  value(t: number): Obj | null {
    const i = this.at(t);
    if (i < 0) return null;
    const snap = this.snaps[Math.floor(i / SNAP_EVERY)]!;
    let v = snap.v && structuredClone(snap.v);
    for (let j = snap.i + 1; j <= i; j++) v = apply(v, this.lines[j]!);
    return v;
  }

  /** "ok", "stale" or "absent" at t */
  state(t: number) {
    if (this.at(t) < 0) return 'absent';
    return this.states.findLast((s) => s.t <= t)?.state ?? 'ok';
  }

  /** leaves that changed in (from, to] */
  changed(from: number, to: number) {
    const out = new Set<string>();
    for (let i = this.at(to); i >= 0 && this.lines[i]!.t > from; i--) {
      const l = this.lines[i]!;
      for (const p of Object.keys(l.set ?? {})) out.add(p);
    }
    return out;
  }

  /** one leaf over the whole file: (unix ms, number or null) */
  series(path: string, pick: (x: unknown) => number | null = num): [number, number | null][] {
    const out: [number, number | null][] = [];
    for (const l of this.lines) {
      if (l.v !== undefined) out.push([l.t, pick(getPath(l.v, path))]);
      else if (l.set && path in l.set) out.push([l.t, pick(l.set[path])]);
    }
    return out;
  }
}

export const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export type Recording = { start: number; end: number; slices: Map<string, Slice> };

/** Reads the file as it arrives: whole lines go in, a torn line waits for the rest, one that doesn't parse is skipped. */
export class NemesisReader {
  rec: Recording = { start: Infinity, end: -Infinity, slices: new Map() };
  private rest = '';
  private decoder = new TextDecoder();

  feed(bytes: Uint8Array, done = false) {
    const text = this.rest + this.decoder.decode(bytes, { stream: !done });
    const lines = text.split('\n');
    this.rest = done ? '' : lines.pop()!;
    const rec = this.rec;
    for (const raw of lines) {
      if (!raw.trim()) continue;
      let l: Line;
      try {
        l = JSON.parse(raw) as Line;
      } catch {
        continue;
      }
      if (typeof l?.t !== 'number' || typeof l?.s !== 'string') continue;
      let s = rec.slices.get(l.s);
      if (!s) rec.slices.set(l.s, (s = new Slice()));
      if (l.state) s.states.push({ t: l.t, state: l.state });
      else s.lines.push(l);
      if (l.t < rec.start) rec.start = l.t;
      if (l.t > rec.end) rec.end = l.t;
    }
    for (const s of rec.slices.values()) s.index();
  }
}

/** Reads a whole file at once. */
export const parse = (text: string): Recording => {
  const r = new NemesisReader();
  r.feed(new TextEncoder().encode(text), true);
  return r.rec;
};

/** The Starlink track as the Nemesis plugin filtered it, about once a second. */
export const track = (rec: Recording) => {
  const out: { at: number; lat: number; lon: number; sigma: number | null; ok: boolean }[] = [];
  const s = rec.slices.get('track');
  if (!s) return out;
  let v: Obj | null = null;
  for (const l of s.lines) {
    v = apply(v, l);
    const lat = num(v?.lat), lon = num(v?.lon);
    if (lat == null || lon == null || v?.state === 'STALE') continue;
    const prev = out.at(-1);
    if (prev && l.t - prev.at < 1000) continue;
    out.push({ at: l.t, lat, lon, sigma: num(v?.sigma), ok: v?.state === 'OK' });
  }
  return out;
};
