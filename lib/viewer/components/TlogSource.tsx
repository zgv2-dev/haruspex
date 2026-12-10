import { createMemo, createSignal, For, Show } from 'solid-js';
import { formatMgrs } from '../mgrs.ts';
import type { Obj } from '../nemesis.ts';
import { enumLabel, fcTrack, modeName, paramReports, statusTexts, tabOf, TABS, Tlog, type Stream } from '../tlog.ts';
import type { Lane, LaneSpec, Pins, Source } from './LogView.tsx';
import { clock, escapeKey, fmt, leafText, LIME, loadOnce, nearest, rows, stepIn, StateTree, type Load, type Playback, type Row } from './ViewerParts.tsx';

/** the file's read, shared with every view that opens it */
export const readTlog = (src: string, size: number) => loadOnce(src, size, () => new Tlog(), (log, bytes, done, total) => log.feed(bytes, done, total));
export const tlogReady = (l: Load<Tlog>) => (l.tick(), l.value.streams.size > 0);

/** Height, speed, the pack, the stick, and how many satellites the GPS still heard: what a bad flight comes down to. */
export const TLOG_LANES: LaneSpec[] = [
  { p: '/GLOBAL_POSITION_INT/relative_alt', label: 'Altitude', unit: 'm', digits: 0 },
  { p: '/VFR_HUD/groundspeed', label: 'Speed', unit: 'm/s', digits: 1 },
  { p: '/SYS_STATUS/voltage_battery', label: 'Voltage', unit: 'V', digits: 1 },
  { p: '/SYS_STATUS/current_battery', label: 'Current', unit: 'A', digits: 0 },
  { p: '/VFR_HUD/throttle', label: 'Throttle', unit: '%', digits: 0 },
  { p: '/GPS_RAW_INT/satellites_visible', label: 'Satellites', unit: '', digits: 0 },
  { p: '/ESC_TELEMETRY_1_TO_4/rpm/min', label: 'Lowest ESC', unit: 'rpm', digits: 0 },
];
const RECENT_MS = 1000;
const QUIET_MS = 5000;

const keyParts = (path: string) => path.split('/').slice(1).map((k) => k.replaceAll('~1', '/').replaceAll('~0', '~'));

/** every leaf of a decoded packet as path → value */
const leaves = (v: Obj, prefix: string, out = new Map<string, unknown>()) => {
  for (const [k, x] of Object.entries(v)) {
    const p = `${prefix}/${escapeKey(k)}`;
    if (x && typeof x === 'object') leaves(x as Obj, p, out);
    else out.set(p, x);
  }
  return out;
};
const n = (v: unknown) => (typeof v === 'number' ? v : null);

/** A tlog as a view source: every message by tab, parameters, the FC's STATUSTEXT log, the FC track and readout. */
export function tlogSource(key: string, load: Load<Tlog>): Source {
  const log = load.value;
  const tick = load.tick;
  const byTab = createMemo(() => {
    tick();
    const out = new Map<string, Stream[]>();
    for (const s of log.streams.values()) {
      const tab = tabOf(log, s);
      // a message id with no definition seen only a few times is resync noise (see Tlog.feed)
      if (tab === 'params' || (!s.def && s.t.length < 10)) continue;
      out.set(tab, [...(out.get(tab) ?? []), s]);
    }
    return out;
  });
  const params = createMemo(() => (tick(), paramReports(log)));
  const texts = createMemo(() => (tick(), statusTexts(log)));
  const tabs = createMemo(() => TABS.filter((id) => (id === 'params' ? params().length : id === 'messages' ? texts().length : byTab().has(id))) as string[]);
  // the tree's open rows outlive switching tabs
  const [open, setOpen] = createSignal(new Set<string>());

  /** the tab's newest packet before t */
  const quietFor = (id: string, t: number) => {
    if (id === 'params' || id === 'messages') return 0;
    let newest = -Infinity;
    for (const s of byTab().get(id) ?? []) {
      const i = log.at(s, t);
      if (i >= 0) newest = Math.max(newest, s.t[i]!);
    }
    return newest === -Infinity ? Infinity : t - newest;
  };

  const fieldOf = (path: string) => {
    const [label, name] = keyParts(path);
    const s = log.byLabel.get(label ?? '');
    return s && name ? { s, f: log.field(s, name) } : undefined;
  };

  function Panel(props: { tab: string; t: number; find: string; pb: Playback; pins: Pins }) {
    const isParams = () => props.tab === 'params';
    const streamsNow = () => (byTab().get(props.tab) ?? []).map((s) => ({ s, i: log.at(s, props.t) })).filter((x) => x.i >= 0);
    const value = createMemo((): Obj | null => {
      if (props.tab === 'messages') return null;
      if (isParams()) {
        const now = new Map<string, number>();
        for (const r of params()) {
          if (r.t > props.t) break;
          now.set(r.id, r.value);
        }
        const out: Obj = {};
        for (const [id, v] of now) ((out[id.split('_')[0]!] ??= {}) as Obj)[id] = v;
        return out;
      }
      const out: Obj = {};
      for (const { s, i } of streamsNow()) out[s.label] = log.decode(s, i);
      return out;
    });
    /** leaves that changed in the last second: a packet then against the one a second before */
    const recent = createMemo(() => {
      const out = new Set<string>();
      if (isParams()) {
        for (const r of params()) {
          if (r.t > props.t) break;
          if (r.t > props.t - RECENT_MS) out.add(`/${escapeKey(r.id.split('_')[0]!)}/${escapeKey(r.id)}`);
        }
        return out;
      }
      for (const { s, i } of streamsNow()) {
        const j = log.at(s, props.t - RECENT_MS);
        if (j === i) continue;
        const prefix = `/${escapeKey(s.label)}`;
        const now = leaves(log.decode(s, i), prefix);
        const then = j >= 0 ? leaves(log.decode(s, j), prefix) : new Map();
        for (const [p, x] of now) if (then.get(p) !== x) out.add(p);
      }
      return out;
    });
    const tree = createMemo(() => {
      const v = value();
      return v ? rows(v, open(), props.find) : [];
    });
    const toggle = (path: string) => {
      const next = new Set(open());
      next.has(path) ? next.delete(path) : next.add(path);
      setOpen(next);
    };
    /** enum names, flight modes and units next to the numbers */
    const display = (row: Row) => {
      if (isParams() || row.kind !== 'leaf' || typeof row.value !== 'number') return undefined;
      const x = fieldOf(row.path);
      if (!x?.f) return undefined;
      if (x.s.def?.name === 'HEARTBEAT' && x.f.name === 'custom_mode' && x.s.sysid === log.vehicle) return modeName(log.mavType, row.value);
      if (x.f.enumName) {
        const name = enumLabel(x.f.enumName, row.value);
        if (name) return name;
      }
      const unit = x.f.unit === 'deg' ? '°' : x.f.unit;
      return unit ? `${leafText(row.value)} ${unit}` : undefined;
    };
    const lanePath = (path: string) => (isParams() ? `/params/${keyParts(path)[1]}` : path);
    const pin = (row: Row) => {
      const f = isParams() ? undefined : fieldOf(row.path)?.f;
      const label = isParams() ? row.key : `${keyParts(row.path)[0]} ${keyParts(row.path).slice(1).join(' ')}`;
      props.pins.toggle({ p: lanePath(row.path), label, unit: f?.unit === 'deg' ? '°' : (f?.unit ?? ''), digits: Number.isInteger(row.value) ? 0 : 2 });
    };
    const messages = createMemo(() => {
      const out = [];
      for (const m of texts()) {
        if (m.t > props.t) break;
        if (!props.find || m.text.toLowerCase().includes(props.find)) out.push(m);
      }
      return out.reverse();
    });
    return (
      <Show
        when={props.tab === 'messages'}
        fallback={<StateTree rows={tree()} recent={recent()} open={(p) => !!props.find || open().has(p)} onToggle={toggle} pinned={(p) => props.pins.pinned(undefined, lanePath(p))} onPin={pin} display={display} />}
      >
        <div class="nv-tree tv-log">
          <For each={messages()} fallback={<div class="nv-empty">No messages yet at this moment</div>}>
            {(m) => (
              <button class="tv-msg" classList={{ bad: m.severity <= 3, warn: m.severity === 4, hot: m.t > props.t - RECENT_MS }} onClick={() => props.pb.seek(m.t)} title="Go to this moment">
                <span class="mono dim">{clock(m.t)}</span>
                <span>{m.text}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
    );
  }

  const series = (lane: Lane): [number, number | null][] => {
    const [label, field, slot] = keyParts(lane.p);
    if (label === 'params') return params().filter((r) => r.id === field).map((r) => [r.t, r.value]);
    const s = log.byLabel.get(label ?? '');
    return s && field ? log.series(s, field, slot) : [];
  };

  const decodedAt = (name: string, t: number) => {
    const s = log.stream(log.vehicle, 1, name);
    if (!s) return null;
    const i = log.at(s, t);
    return i < 0 ? null : log.decode(s, i);
  };

  function Readout(props: { t: number; compact: boolean }) {
    const at = (name: string) => createMemo(() => (tick(), decodedAt(name, props.t)));
    const pos = at('GLOBAL_POSITION_INT'), gps = at('GPS_RAW_INT'), hb = at('HEARTBEAT'), hud = at('VFR_HUD'), home = at('HOME_POSITION');
    const fix = () => n(gps()?.fix_type);
    const home2 = createMemo(() => {
      const p = pos(), h = home();
      const lat1 = n(h?.latitude), lon1 = n(h?.longitude), lat2 = n(p?.lat), lon2 = n(p?.lon);
      if (!lat1 || !lon1 || !lat2 || !lon2) return null;
      const r = Math.PI / 180;
      const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
      const km = 12742 * Math.asin(Math.sqrt(a));
      const y = Math.sin(dLon) * Math.cos(lat2 * r);
      const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos(dLon);
      return { km, bearing: ((Math.atan2(y, x) / r) + 360) % 360 };
    });
    const guess = () => fix() != null && fix()! < 3;
    // 0,0 is what the FC sends before it has any position at all
    const mgrs = () => (n(pos()?.lat) || n(pos()?.lon) ? formatMgrs(n(pos()?.lat), n(pos()?.lon)) : null) ?? '—';
    return (
      <Show
        when={!props.compact}
        fallback={
          <span class="mono">
            FC <span classList={{ 'tv-guess': guess() }}>{mgrs()}</span> · Alt {fmt(n(pos()?.relative_alt), 0)} m
          </span>
        }
      >
        <span class="mono big" classList={{ 'tv-guess': guess() }} title={guess() ? "The FC's own estimate: the GPS had no fix" : undefined}>
          {mgrs()}
        </span>
        <span class="mono">
          {hb() ? `${modeName(log.mavType, n(hb()!.custom_mode) ?? 0)} · ${(n(hb()!.base_mode) ?? 0) & 128 ? 'armed' : 'disarmed'}` : '—'}
          {' · '}
          <span classList={{ 'tv-nofix': guess() }}>
            {fix() == null ? 'no GPS' : (enumLabel('GPS_FIX_TYPE', fix()!) ?? `fix ${fix()}`).replaceAll('_', ' ')} · {fmt(n(gps()?.satellites_visible), 0)} sats
          </span>
        </span>
        <span class="mono">
          Alt {fmt(n(pos()?.relative_alt), 0)} m · {fmt(n(hud()?.groundspeed), 1)} m/s
          <Show when={home2()}>{(h) => <> · Home {h().km.toFixed(2)} km · {h().bearing.toFixed(0)}°</>}</Show>
        </span>
      </Show>
    );
  }

  const quietText = (ms: number) => (ms === Infinity ? 'not yet' : ms > QUIET_MS ? `quiet ${Math.round(ms / 1000)} s` : '');
  return {
    key,
    name: 'tlog',
    progress: load.progress,
    tick,
    start: createMemo(() => (tick(), log.start)),
    end: createMemo(() => (tick(), log.end)),
    tabs,
    quiet: (tab, t) => quietText(quietFor(tab, t)),
    findHint: (tab) => (tab === 'messages' ? 'Find a message' : tab === 'params' ? 'Find a parameter' : 'Find a field'),
    Panel,
    series,
    track: createMemo(() => (tick(), fcTrack(log))),
    color: LIME,
    dot: '#f2f5ec',
    Readout,
    defaults: TLOG_LANES,
    step: (t, dir) => nearest([...log.streams.values()].map((s) => stepIn(s.t.length, (i) => s.t[i]!, t, dir)), dir),
  };
}
