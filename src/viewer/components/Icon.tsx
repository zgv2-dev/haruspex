import { For, Show } from 'solid-js';

export type IconName =
  | 'overview'
  | 'flights'
  | 'history'
  | 'vehicles'
  | 'admin'
  | 'plus'
  | 'search'
  | 'chevron'
  | 'arrow'
  | 'check'
  | 'x'
  | 'wrench'
  | 'upload'
  | 'trash'
  | 'pencil'
  | 'user'
  | 'alert'
  | 'key'
  | 'logout'
  | 'copy'
  | 'split'
  | 'merge'
  | 'filter'
  | 'grid'
  | 'list'
  | 'back'
  | 'down'
  | 'sort'
  | 'calendar'
  | 'download'
  | 'file'
  | 'eye'
  | 'eye-off'
  | 'image'
  | 'trace'
  | 'chip'
  | 'nemesis'
  | 'pin'
  | 'play'
  | 'pause'
  | 'frame-back'
  | 'frame-next'
  | 'volume'
  | 'muted'
  | 'expand'
  | 'settings'
  | 'laptop';

/**
 * One set: 24 grid with an 18-unit live area, a single 1.6 line with round ends, rounded box corners, no fills.
 * The line weight is fixed here on purpose; call sites don't override it.
 */
const paths: Record<IconName, string[]> = {
  overview: ['M4 4v14a2 2 0 0 0 2 2h14', 'M9 16v-3', 'M13.5 16V7', 'M18 16v-6'],
  flights: ['M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M8 18h7.5a3 3 0 0 0 0-6h-7a3 3 0 0 1 0-6H16'],
  history: ['M4 12a8 8 0 1 0 2.6-5.9L4 8.5', 'M4 4v4.5h4.5', 'M12 8v4l3 2'],
  vehicles: ['M3 12.5h6', 'M15 12.5h6', 'M6 12.5l3 3.5h6l3-3.5', 'M9 16l-1.5 3.5', 'M15 16l1.5 3.5', 'M5 5.5h5', 'M14 5.5h5', 'M7.5 5.5 10 8.5h4l2.5-3'],
  admin: ['M12 3 5 6v5.5c0 4.3 2.9 7.6 7 9.5 4.1-1.9 7-5.2 7-9.5V6z', 'M12 11.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M9 16a3.2 3.2 0 0 1 6 0'],
  plus: ['M12 5v14', 'M5 12h14'],
  search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'm16 16 4 4'],
  chevron: ['m9 6 6 6-6 6'],
  arrow: ['M5 12h14', 'm13 6 6 6-6 6'],
  check: ['m5 12.5 4.5 4.5L19 7'],
  x: ['M6 6l12 12', 'M18 6 6 18'],
  wrench: ['M20 8.5a4.5 4.5 0 1 1-4.5-4.5', 'M12.3 11.7 4.5 19.5'],
  upload: ['M12 16V4', 'm7 9 5-5 5 5', 'M5 20h14'],
  trash: ['M4 7h16', 'M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2', 'M6 7l.800 11.1a2 2 0 0 0 2 1.9h6.4a2 2 0 0 0 2-1.9L18 7', 'M10 11v5', 'M14 11v5'],
  pencil: ['M4 20l1-4L16 5l3 3L8 19z', 'm14 7 3 3'],
  laptop: ['M6 5h12a1 1 0 0 1 1 1v10H5V6a1 1 0 0 1 1-1z', 'M3 19h18'],
  settings: ['M4 7h10', 'M18 7h2', 'M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M4 17h4', 'M12 17h8', 'M10 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M5 20a7 7 0 0 1 14 0'],
  alert: ['M12 4 3.5 19a.700.7 0 0 0 .600 1h15.8a.700.7 0 0 0 .600-1z', 'M12 10v4', 'M12 17h.01'],
  key: ['M8 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M12 12h8', 'M20 12v3', 'M16.5 12v2'],
  logout: ['M10 4H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3', 'm15 8 4 4-4 4', 'M19 12H10'],
  copy: ['M11 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z', 'M6 15a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2'],
  split: ['M4 12h5', 'M9 12c3 0 3-5 6-5h5', 'M9 12c3 0 3 5 6 5h5', 'm17.5 4.5 2.5 2.5-2.5 2.5', 'm17.5 14.5 2.5 2.5-2.5 2.5'],
  merge: ['M4 7h4c3 0 3 5 6 5h6', 'M4 17h4c3 0 3-5 6-5', 'm17 9 3 3-3 3'],
  filter: ['M4 6h16', 'M7 12h10', 'M10 18h4'],
  grid: ['M5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M15 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M5 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z', 'M15 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z'],
  list: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'],
  back: ['M19 12H5', 'm11 6-6 6 6 6'],
  down: ['m6 9 6 6 6-6'],
  sort: ['m8 9 4-4 4 4', 'm8 15 4 4 4-4'],
  calendar: ['M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M4 10h16', 'M8.5 3v4', 'M15.5 3v4'],
  download: ['M12 4v12', 'm7 11 5 5 5-5', 'M5 20h14'],
  file: ['M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M14 3v5h5'],
  eye: ['M3 12c2-3.7 5.2-6 9-6s7 2.3 9 6c-2 3.7-5.2 6-9 6s-7-2.3-9-6z', 'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'],
  'eye-off': ['M3 12c2-3.7 5.2-6 9-6s7 2.3 9 6c-2 3.7-5.2 6-9 6s-7-2.3-9-6z', 'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M5 5l14 14'],
  image: ['M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'm4.5 16.5 4.5-4.5 4 4 2.5-2.5 4 4', 'M15 9h.01'],
  trace: ['M3 12h4l2.5-6 5 12 2.5-6h4'],
  chip: ['M9 7h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z', 'M10 4v3', 'M14 4v3', 'M10 17v3', 'M14 17v3', 'M4 10h3', 'M4 14h3', 'M17 10h3', 'M17 14h3'],
  nemesis: ['M12 3c-4.1 0-7 2.9-7 7 0 4.6 3.4 8.8 7 11 3.6-2.2 7-6.4 7-11 0-4.1-2.9-7-7-7z', 'M7.6 10.8c1.5 0 2.5.9 2.7 2.3-1.5 0-2.5-.9-2.7-2.3z', 'M16.4 10.8c-1.5 0-2.5.9-2.7 2.3 1.5 0 2.5-.9 2.7-2.3z'],
  play: ['M8 5.5v13a.6.6 0 0 0 .9.5l10.2-6.5a.6.6 0 0 0 0-1L8.9 5a.6.6 0 0 0-.9.5z'],
  pause: ['M8 5v14', 'M16 5v14'],
  'frame-back': ['M6 5v14', 'M18 6.2v11.6a.6.6 0 0 1-.9.5L10 12.5a.6.6 0 0 1 0-1l7.1-5.8a.6.6 0 0 1 .9.5z'],
  'frame-next': ['M18 5v14', 'M6 6.2v11.6a.6.6 0 0 0 .9.5l7.1-5.8a.6.6 0 0 0 0-1L6.9 5.7a.6.6 0 0 0-.9.5z'],
  volume: ['M4 10v4h3.5L12 18V6L7.5 10z', 'M15.5 9a4 4 0 0 1 0 6', 'M18 6.5a7.5 7.5 0 0 1 0 11'],
  muted: ['M4 10v4h3.5L12 18V6L7.5 10z', 'm16 10 4 4', 'm20 10-4 4'],
  expand: ['M4 9V5a1 1 0 0 1 1-1h4', 'M15 4h4a1 1 0 0 1 1 1v4', 'M20 15v4a1 1 0 0 1-1 1h-4', 'M9 20H5a1 1 0 0 1-1-1v-4'],
  pin: ['M12 21c3.5-3.4 6-7 6-10.5a6 6 0 0 0-12 0C6 14 8.5 17.6 12 21z', 'M12 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
};

export const Icon = (props: { name: IconName; size?: number; class?: string }) => (
  <svg
    class={props.class}
    width={props.size ?? 18}
    height={props.size ?? 18}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <For each={paths[props.name]}>{(d) => <path d={d} />}</For>
  </svg>
);

/** Product logo: a map heading arrow inside curly braces, drawn in the icon set's thin round line. */
export const Logo = (props: { size?: number }) => {
  const s = props.size ?? 30;
  return (
    <svg
      width={s}
      height={s}
      viewBox="0 0 32 32"
      fill="none"
      stroke="var(--lime)"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M8.5 4.5C6 4.5 5 5.5 5 8v4.5c0 2-1 3.5-2.5 3.5C4 16 5 17.5 5 19.5V24c0 2.5 1 3.5 3.5 3.5" />
      <path d="M23.5 4.5C26 4.5 27 5.5 27 8v4.5c0 2 1 3.5 2.5 3.5-1.5 0-2.5 1.5-2.5 3.5V24c0 2.5-1 3.5-3.5 3.5" />
      <path d="M22.5 9.5 9.5 14.6l5.5 2.4 2.4 5.5z" />
    </svg>
  );
};

/** Simple line silhouettes for the fleet screen. */
export const AirframeIcon = (props: { kind: string; size?: number }) => {
  const s = props.size ?? 40;
  const kind = () => props.kind;
  return (
    <svg
      width={s}
      height={s}
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <Show
        when={kind() === 'quad' || kind() === 'hexa' || kind() === 'octo'}
        fallback={
          <Show
            when={kind() === 'plane' || kind() === 'vtol'}
            fallback={
              <Show when={kind() === 'heli'} fallback={<path d="M24 8l14 8v16l-14 8-14-8V16z" />}>
                <path d="M12 14h24M24 14v13M18 34h12l-2-7h-8z" />
                <path d="M10 11h4M34 11h4" />
              </Show>
            }
          >
            <path d="M24 7 42 24 24 41 6 24z" />
            <path d="M24 18v12M17 27h14" />
            <Show when={kind() === 'vtol'}>
              <circle cx="24" cy="24" r="4" />
              <path d="M10 12v8M38 12v8" />
            </Show>
          </Show>
        }
      >
        <Show when={kind() === 'quad'}>
          <circle cx="13" cy="13" r="4" />
          <circle cx="35" cy="13" r="4" />
          <circle cx="13" cy="35" r="4" />
          <circle cx="35" cy="35" r="4" />
          <path d="M16 16 32 32M32 16 16 32M20 20h8v8h-8z" />
        </Show>
        <Show when={kind() === 'hexa'}>
          <circle cx="24" cy="9" r="3.4" />
          <circle cx="39" cy="17.5" r="3.4" />
          <circle cx="39" cy="30.5" r="3.4" />
          <circle cx="24" cy="39" r="3.4" />
          <circle cx="9" cy="30.5" r="3.4" />
          <circle cx="9" cy="17.5" r="3.4" />
          <path d="M24 12v24M11 19l26 10M37 19 11 29" opacity=".7" />
          <rect x="20" y="20" width="8" height="8" rx="1" />
        </Show>
        <Show when={kind() === 'octo'}>
          <circle cx="24" cy="7" r="3" />
          <circle cx="36" cy="12" r="3" />
          <circle cx="41" cy="24" r="3" />
          <circle cx="36" cy="36" r="3" />
          <circle cx="24" cy="41" r="3" />
          <circle cx="12" cy="36" r="3" />
          <circle cx="7" cy="24" r="3" />
          <circle cx="12" cy="12" r="3" />
          <circle cx="24" cy="24" r="5" />
          <path d="M24 10v9M31 17l-5 5M38 24h-9M31 31l-5-5M24 38v-9M17 31l5-5M10 24h9M17 17l5 5" opacity=".55" />
        </Show>
      </Show>
    </svg>
  );
};
