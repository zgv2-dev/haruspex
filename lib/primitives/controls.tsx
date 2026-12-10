import { For, splitProps, type JSX, type ParentProps } from 'solid-js';
import { Icon, type IconName } from './Icon.tsx';

// The library's controls. Each is a thin wrapper over its class in styles/primitives.css or styles/viewer.css, so
// markup that uses the classes directly (most of flog) and markup that uses these look the same.

type ButtonAttrs = JSX.ButtonHTMLAttributes<HTMLButtonElement>;

/** Pill button. One `primary` (lime) per screen; `sm` for toolbars. */
export function Button(props: ButtonAttrs & { variant?: 'primary' | 'plain'; size?: 'md' | 'sm'; icon?: IconName }) {
  const [own, rest] = splitProps(props, ['variant', 'size', 'icon', 'class', 'children']);
  return (
    <button {...rest} class={['btn', own.variant === 'primary' && 'primary', own.size === 'sm' && 'sm', own.class].filter(Boolean).join(' ')}>
      {own.icon && <Icon name={own.icon} />}
      {own.children}
    </button>
  );
}

/** Round icon button; `label` is its accessible name and tooltip. */
export function IconButton(props: ButtonAttrs & { icon: IconName; label: string; ghost?: boolean; size?: 'md' | 'sm' }) {
  const [own, rest] = splitProps(props, ['icon', 'label', 'ghost', 'size', 'class']);
  return (
    <button {...rest} aria-label={own.label} title={own.label} class={['icon-btn', own.ghost && 'ghost', own.size === 'sm' && 'sm', own.class].filter(Boolean).join(' ')}>
      <Icon name={own.icon} />
    </button>
  );
}

/** Small mono chip on glass, for a value that cycles on click (height scale, speed). */
export function Chip(props: ButtonAttrs) {
  const [own, rest] = splitProps(props, ['class']);
  return <button {...rest} class={['nv-chip', own.class].filter(Boolean).join(' ')} />;
}

/** Two to four mutually exclusive options on glass (2D | 3D). */
export function Segmented<T extends string>(props: { options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div class="nv-seg" role="group" aria-label={props.label}>
      <For each={props.options}>
        {(o) => (
          <button classList={{ on: props.value === o.value }} aria-pressed={props.value === o.value} onClick={() => props.onChange(o.value)}>
            {o.label}
          </button>
        )}
      </For>
    </div>
  );
}

/** Glass panel; `flush` clips its content to the rounded corners. */
export function Panel(props: ParentProps<JSX.HTMLAttributes<HTMLElement> & { flush?: boolean }>) {
  const [own, rest] = splitProps(props, ['flush', 'class', 'children']);
  return (
    <section {...rest} class={['panel', own.flush && 'flush', own.class].filter(Boolean).join(' ')}>
      {own.children}
    </section>
  );
}
