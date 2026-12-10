import { createEffect, createMemo, Show } from 'solid-js';
import { LogView } from './LogView.tsx';
import { readTlog, TLOG_LANES, tlogReady, tlogSource } from './TlogSource.tsx';
import type { TrackPt, ViewerEvent } from './ViewerParts.tsx';

/** A sortie's tlog: the FC's track on the map, every message as it was at the cursor, key values over time.
 *  It shows up as soon as the first packets are in and fills in while the rest is read. */
export function TlogViewer(props: { src: string; size?: number; events: ViewerEvent[]; sky?: TrackPt[]; onError: () => void }) {
  const load = createMemo(() => readTlog(props.src, props.size ?? 0));
  createEffect(() => {
    const l = load();
    if (l.failed() || (l.progress().done && !tlogReady(l))) props.onError();
  });
  return (
    <Show when={tlogReady(load()) && load()} keyed fallback={<div class="nv-loading">Reading the log…</div>}>
      {(l) => {
        // made once: a source built inside the prop would be a new one (with new memos) on every read
        const source = tlogSource('tlog', l);
        return <LogView sources={[source]} events={props.events} laneKey="flog.tlog.lanes" defaults={TLOG_LANES.map((x) => ({ ...x, src: 'tlog' }))} sky={props.sky} />;
      }}
    </Show>
  );
}
