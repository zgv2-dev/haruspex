import { createSignal, For, onCleanup, Show } from 'solid-js';
import { render } from 'solid-js/web';
import { Icon } from '../lib/primitives/Icon.tsx';
import { TlogViewer } from '../lib/viewer/components/TlogViewer.tsx';
import '../lib/styles/base.css';
import '../lib/styles/primitives.css';
import '../lib/styles/viewer.css';
import './app.css';

/** An opened file: read straight from disk through an object URL, so it never leaves the browser. */
type Opened = { name: string; size: number; url: string; failed: boolean };

const fileSize = (b: number) => (b < 1e6 ? `${(b / 1e3).toFixed(1)} KB` : `${(b / 1e6).toFixed(1)} MB`);

function App() {
  const [files, setFiles] = createSignal<Opened[]>([]);
  const [index, setIndex] = createSignal(0);
  const [over, setOver] = createSignal(false);
  let input!: HTMLInputElement;

  const add = (list: FileList | File[]) => {
    const fresh = [...list].map((f) => ({ name: f.name, size: f.size, url: URL.createObjectURL(f), failed: false }));
    if (!fresh.length) return;
    setIndex(files().length);
    setFiles([...files(), ...fresh]);
  };
  const closeAll = () => {
    for (const f of files()) URL.revokeObjectURL(f.url);
    setFiles([]);
    setIndex(0);
  };
  const current = () => files()[index()];

  // Install shows only when the browser offers it (not installed yet, supported browser)
  type InstallPrompt = Event & { prompt: () => Promise<void> };
  const [installer, setInstaller] = createSignal<InstallPrompt | null>(null);
  const offer = (e: Event) => (e.preventDefault(), setInstaller(() => e as InstallPrompt));
  const installed = () => setInstaller(null);
  window.addEventListener('beforeinstallprompt', offer);
  window.addEventListener('appinstalled', installed);
  onCleanup(() => (window.removeEventListener('beforeinstallprompt', offer), window.removeEventListener('appinstalled', installed)));

  // the whole window takes a drop, on the start screen and over an open log
  let depth = 0;
  const enter = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && (e.preventDefault(), depth++, setOver(true));
  const leave = () => --depth <= 0 && ((depth = 0), setOver(false));
  const overHandler = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && e.preventDefault();
  const drop = (e: DragEvent) => {
    e.preventDefault();
    depth = 0;
    setOver(false);
    if (e.dataTransfer?.files.length) add(e.dataTransfer.files);
  };
  window.addEventListener('dragenter', enter);
  window.addEventListener('dragleave', leave);
  window.addEventListener('dragover', overHandler);
  window.addEventListener('drop', drop);
  onCleanup(() => {
    window.removeEventListener('dragenter', enter);
    window.removeEventListener('dragleave', leave);
    window.removeEventListener('dragover', overHandler);
    window.removeEventListener('drop', drop);
  });

  // an installed app opens .tlog files from the file manager ("Open with haruspex")
  (window as any).launchQueue?.setConsumer(async (params: { files: FileSystemFileHandle[] }) => {
    const opened = await Promise.all(params.files.map((h) => h.getFile()));
    if (opened.length) add(opened);
  });

  return (
    <>
      <input ref={input} type="file" accept=".tlog" multiple hidden onChange={(e) => (add(e.currentTarget.files ?? []), (e.currentTarget.value = ''))} />
      <Show
        when={current()}
        fallback={
          <main class="tv-landing" classList={{ over: over() }}>
            <Show when={installer()}>
              {(p) => (
                <button class="btn sm tv-install" onClick={async () => (await p().prompt(), setInstaller(null))}>
                  <Icon name="download" />
                  Install
                </button>
              )}
            </Show>
            <img class="tv-mark" src="icon.svg" alt="" width="72" height="72" />
            <h1>haruspex</h1>
            <button class="btn primary tv-open" onClick={() => input.click()} autofocus>
              <Icon name="upload" />
              Open a tlog
            </button>
            <p class="tv-note">
              <span class="tv-drop-hint">or drop it anywhere · </span>read in this browser, never uploaded
            </p>
          </main>
        }
      >
        {(f) => (
          <div class="gallery tv-view" classList={{ over: over() }} style={{ '--switch-n': files().length }}>
            <header class="gallery-head">
              <button class="icon-btn ghost gallery-close" aria-label="Close all" title="Close all" onClick={closeAll}>
                <Icon name="x" />
              </button>
              <div class="gallery-title">
                <h3 class="name" title={f().name}>{f().name}</h3>
                <span class="meta">tlog · {fileSize(f().size)}</span>
              </div>
              <Show when={files().length > 1}>
                <span class="gallery-count">
                  {index() + 1} / {files().length}
                </span>
              </Show>
              <div class="gallery-actions">
                <button class="icon-btn ghost" aria-label="Open more files" title="Open more files" onClick={() => input.click()}>
                  <Icon name="plus" />
                </button>
              </div>
            </header>
            <div class="gallery-stage" classList={{ wide: !f().failed }}>
              <Show
                when={!f().failed}
                fallback={
                  <div class="gallery-file">
                    <span class="ft">
                      <Icon name="alert" />
                    </span>
                    <span class="name">{f().name}</span>
                    <span class="meta">Not a readable tlog</span>
                  </div>
                }
              >
                {/* keyed on the file: each one gets its own viewer, its read stays cached when switching back */}
                <Show when={f().url} keyed>
                  {(url) => <TlogViewer src={url} size={f().size} events={[]} onError={() => setFiles(files().map((x) => (x.url === url ? { ...x, failed: true } : x)))} />}
                </Show>
              </Show>
            </div>
            <Show when={files().length > 1}>
              <div class="gallery-strip" role="tablist" aria-label="Files">
                <For each={files()}>
                  {(x, i) => (
                    <button role="tab" class="gallery-thumb" classList={{ on: i() === index() }} aria-selected={i() === index()} aria-label={x.name} title={x.name} onClick={() => setIndex(i())}>
                      <span class="poster-failed">
                        <Icon name={x.failed ? 'alert' : 'trace'} />
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        )}
      </Show>
      <Show when={over()}>
        <div class="tv-over" aria-hidden="true">
          <span>Drop to open</span>
        </div>
      </Show>
    </>
  );
}

render(() => <App />, document.getElementById('root')!);

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js');
