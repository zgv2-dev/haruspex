import { createEffect, createMemo, createSignal, For, lazy, on, Show, Suspense, type Accessor, type Component } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { Icon } from './Icon.tsx';
import { estimateEnd, nearest, nextColor, pathOf, Timeline, TrackMap, usePlayback, withColors, type Playback, type Progress, type TrackPt, type ViewerEvent } from './ViewerParts.tsx';

/** A timeline lane: a value of one source over the whole flight. `s` names a Nemesis slice; tlog lanes leave it out. */
export type Lane = { src: string; s?: string; p: string; label: string; unit: string; digits: number; last?: boolean; color?: string };
export type LaneSpec = Omit<Lane, 'src' | 'color'>;
export type Pins = { pinned: (s: string | undefined, p: string) => boolean; toggle: (lane: LaneSpec) => void };

/** One log file as the shared view needs it: its time span, tabs, the panel for a tab, lanes, track and readout. */
export type Source = {
  key: string;
  /** shown over its tabs when several logs share the view */
  name: string;
  progress: Accessor<Progress>;
  tick: Accessor<number>;
  start: Accessor<number>;
  end: Accessor<number>;
  tabs: Accessor<string[]>;
  /** '' when the tab is live at t, else why it isn't ("quiet 12 s", "not yet", a slice state) */
  quiet: (tab: string, t: number) => string;
  findHint: (tab: string) => string;
  Panel: Component<{ tab: string; t: number; find: string; pb: Playback; pins: Pins }>;
  series: (lane: Lane) => [number, number | null][];
  track: Accessor<TrackPt[]>;
  color: string;
  dot: string;
  Readout: Component<{ t: number; compact: boolean }>;
  defaults: LaneSpec[];
  /** the next (dir 1) or previous (-1) moment this log holds any data, strictly past t; null at its end */
  step: (t: number, dir: 1 | -1) => number | null;
};

// Cesium is big: it loads only the first time someone opens the 3D view
const Globe = lazy(() => import('./Globe.tsx').then((m) => ({ default: m.Globe })));
const HEIGHTS = [1, 3, 10];

const READOUT_PAD = 140;
const COMPACT_PAD = 22;

/** The viewer layout for one log or several: map with the readout, tabs with the value tree, lanes, transport. */
export function LogView(props: { sources: Source[]; events: ViewerEvent[]; laneKey: string; defaults: Lane[]; sky?: TrackPt[] }) {
  const sources = () => props.sources;
  const start = createMemo(() => Math.min(...sources().map((s) => s.start())));
  const loadedEnd = createMemo(() => Math.max(...sources().map((s) => s.end())));
  const progress = createMemo((): Progress => {
    const all = sources().map((s) => s.progress());
    return { read: all.reduce((n, p) => n + p.read, 0), total: all.reduce((n, p) => n + p.total, 0), done: all.every((p) => p.done) };
  });
  const end = () => Math.max(...sources().map((s) => estimateEnd(s.start(), s.end(), s.progress())));
  const span = () => Math.max(1, end() - start());
  const pb = usePlayback(start, loadedEnd);
  const t = pb.t;

  // ---- tabs: every source's, grouped under its name when there are several

  const tabs = createMemo(() => sources().flatMap((s) => s.tabs().map((id) => ({ s, id, key: `${s.key}:${id}` }))));
  const [picked, setPicked] = createSignal('');
  const current = createMemo(() => tabs().find((x) => x.key === picked()) ?? tabs()[0]);
  createEffect(() => current() && current()!.key !== picked() && setPicked(current()!.key));
  const [filter, setFilter] = createSignal('');
  const find = () => filter().trim().toLowerCase();
  const quiet = () => (current() ? current()!.s.quiet(current()!.id, t()) : '');

  // ---- lanes, saved per view

  const saved = (): Lane[] => {
    try {
      const v = JSON.parse(localStorage.getItem(props.laneKey) ?? '');
      // lanes saved before they named their source belong to the view's only source
      return Array.isArray(v) ? v.map((l: Lane) => ({ ...l, src: l.src ?? props.sources[0]!.key })) : props.defaults;
    } catch {
      return props.defaults;
    }
  };
  const [lanes, setLanes] = createSignal<Lane[]>(withColors(saved()));
  createEffect(on(lanes, (l) => localStorage.setItem(props.laneKey, JSON.stringify(l)), { defer: true }));
  const pinsFor = (src: Source): Pins => {
    const same = (l: Lane, s: string | undefined, p: string) => l.src === src.key && (l.s ?? '') === (s ?? '') && l.p === p;
    return {
      pinned: (s, p) => lanes().some((l) => same(l, s, p)),
      toggle: (lane) =>
        setLanes(lanes().some((l) => same(l, lane.s, lane.p)) ? lanes().filter((l) => !same(l, lane.s, lane.p)) : [...lanes(), { ...lane, src: src.key, color: nextColor(lanes()) }]),
    };
  };
  // a lane whose source or value isn't in these files stays saved but isn't drawn
  const drawn = createMemo(() => {
    const out = [];
    for (const l of lanes()) {
      const src = sources().find((s) => s.key === l.src);
      if (!src) continue;
      src.tick();
      const pts = src.series(l);
      if (!pts.length) continue;
      out.push({ label: l.label, unit: l.unit, digits: l.digits, color: l.color!, title: `${sources().length > 1 ? `${src.name} ` : ''}${l.s ? `${l.s}` : ''}${l.p.replaceAll('/', ' ')}`.trim(), pts, ...pathOf(pts, start(), span()) });
    }
    return out;
  });
  const drawnLanes = () => lanes().filter((l) => sources().some((s) => s.key === l.src && (s.tick(), s.series(l).length)));
  const unpin = (i: number) => {
    const gone = drawnLanes()[i];
    setLanes(lanes().filter((l) => l !== gone));
  };
  const recolor = (i: number, color: string) => {
    const it = drawnLanes()[i];
    setLanes(lanes().map((l) => (l === it ? { ...l, color } : l)));
  };

  // ---- map: the first log with a track draws it, the next one's track goes under it

  const primary = createMemo(() => sources().find((s) => s.track().length) ?? sources()[0]!);
  const sky = createMemo(() => sources().find((s) => s !== primary() && s.track().length)?.track() ?? props.sky);
  const others = () => sources().filter((s) => s !== primary());
  const hasAlt = () => primary().track().some((p) => p.alt != null);
  const [view, setView] = createSignal<'2d' | '3d'>(localStorage.getItem('haruspex.view') === '3d' ? '3d' : '2d');
  const [height, setHeight] = createSignal(Number(localStorage.getItem('haruspex.height')) || 1);
  createEffect(on(view, (v) => localStorage.setItem('haruspex.view', v), { defer: true }));
  createEffect(on(height, (h) => localStorage.setItem('haruspex.height', String(h)), { defer: true }));
  const globe = () => view() === '3d' && hasAlt();

  return (
    <div class="nv">
      <div class="nv-top">
        <div class="nv-map-box">
          <Show
            when={globe()}
            fallback={<TrackMap pts={primary().track()} t={t()} color={primary().color} dot={primary().dot} sky={sky()} padTop={READOUT_PAD + others().length * COMPACT_PAD} reading={!progress().done} />}
          >
            <Suspense fallback={<div class="nv-loading nv-map">Loading the globe…</div>}>
              <Globe pts={primary().track()} t={t()} color={primary().color} dot={primary().dot} exaggerate={height()} />
            </Suspense>
          </Show>
          <Show when={hasAlt()}>
            <div class="nv-views" classList={{ globe: globe() }}>
              <Show when={globe()}>
                <button class="nv-chip" title="Height scale" aria-label={`Height scale ×${height()}`} onClick={() => setHeight(HEIGHTS[(HEIGHTS.indexOf(height()) + 1) % HEIGHTS.length]!)}>
                  ×{height()}
                </button>
              </Show>
              <div class="nv-seg" role="group" aria-label="Map view">
                <button classList={{ on: !globe() }} aria-pressed={!globe()} onClick={() => setView('2d')}>2D</button>
                <button classList={{ on: globe() }} aria-pressed={globe()} onClick={() => setView('3d')}>3D</button>
              </div>
            </div>
          </Show>
          <div class="nv-readout">
            <Dynamic component={primary().Readout} t={t()} compact={false} />
            <For each={others()}>{(s) => <Dynamic component={s.Readout} t={t()} compact />}</For>
          </div>
        </div>

        <aside class="nv-state">
          <div class="nv-tabs">
            <For each={sources()}>
              {(s) => (
                <div class="nv-tabgroup" role="tablist" aria-label={s.name}>
                  <Show when={sources().length > 1}>
                    <span class="nv-group" aria-hidden="true">{s.name}</span>
                  </Show>
                  <For each={s.tabs()}>
                    {(id) => {
                      const key = `${s.key}:${id}`;
                      const why = () => s.quiet(id, t());
                      return (
                        <button role="tab" class="nv-tab" classList={{ on: current()?.key === key, quiet: !!why() }} aria-selected={current()?.key === key} onClick={() => setPicked(key)} title={why() ? `${id}: ${why()}` : id}>
                          {id}
                        </button>
                      );
                    }}
                  </For>
                </div>
              )}
            </For>
          </div>
          <div class="nv-find">
            <Icon name="search" />
            <input placeholder={current()?.s.findHint(current()!.id) ?? 'Find a field'} value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} aria-label="Find" />
            <Show when={quiet()}>
              <span class="nv-quiet" classList={{ calm: !progress().done }}>{quiet()}</span>
            </Show>
          </div>
          <Show when={current()} keyed>
            {(c) => <Dynamic component={c.s.Panel} tab={c.id} t={t()} find={find()} pb={pb} pins={pinsFor(c.s)} />}
          </Show>
        </aside>
      </div>

      <Timeline start={start()} end={end()} pb={pb} onStep={(dir) => nearest(sources().map((s) => s.step(pb.t(), dir)), dir)} lanes={drawn()} onUnpin={unpin} onColor={recolor} events={props.events} frontier={loadedEnd()} progress={progress()} />
    </div>
  );
}
