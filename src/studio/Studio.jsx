import { useEffect, useState } from 'react';
import { Sun, Moon, ArrowLeft } from 'lucide-react';
import { useStudioModel } from './model.js';
import { AddSheet } from './common.jsx';
import { Tide } from './tide/Tide.jsx';
import { Envelope } from './envelope/Envelope.jsx';
import { Aura } from './aura/Aura.jsx';
import './studio.css';
import './tide/tide.css';
import './envelope/envelope.css';
import './aura/aura.css';

/**
 * Design preview (#/studio). Three new directions for the app, each built as working screens
 * on your real data: Today, Budget, Debt payoff and adding a transaction. Nothing here changes
 * the rest of the app; it exists so a direction can be chosen before it is built out fully.
 */
export const DIRECTIONS = [
  { id: 'tide', name: 'Tide', line: 'Your month as a water level. Glass, calm, native.', App: Tide, saved: 'Added' },
  { id: 'envelope', name: 'Envelope', line: 'Your money in five envelopes. Bold, tactile, playful.', App: Envelope, saved: 'Filed' },
  { id: 'aura', name: 'Aura', line: 'One glowing number, and your month on a line. Dark, quiet.', App: Aura, saved: 'Logged' },
];
const PAGES = ['today', 'budget', 'debt'];
const MODE_KEY = 'financeos_studio_mode';

function parse() {
  const [, dir, page] = window.location.hash.replace(/^#\/?/, '').split('/');
  return {
    dir: DIRECTIONS.some((d) => d.id === dir) ? dir : 'tide',
    page: PAGES.includes(page) ? page : 'today',
  };
}

function initialMode() {
  try {
    const m = localStorage.getItem(MODE_KEY);
    if (m === 'light' || m === 'dark') return m;
  } catch { /* ignore */ }
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

export function Studio() {
  const [route, setRoute] = useState(parse);
  const [mode, setMode] = useState(initialMode);
  const [adding, setAdding] = useState(null);
  const model = useStudioModel();

  useEffect(() => {
    const on = () => { setRoute(parse()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // The page behind the preview (overscroll, status bar) takes the preview's colour.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.studio = `${route.dir}-${mode}`;
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* ignore */ }
    const bg = getComputedStyle(document.querySelector('.st') ?? root).getPropertyValue('--st-bg').trim();
    const meta = document.querySelector('meta[name="theme-color"]');
    const before = meta?.getAttribute('content');
    if (bg && meta) meta.setAttribute('content', bg);
    return () => { delete root.dataset.studio; if (before && meta) meta.setAttribute('content', before); };
  }, [route.dir, mode]);

  const go = (page) => { window.location.hash = `/studio/${route.dir}/${page}`; };
  const pick = (dir) => { window.location.hash = `/studio/${dir}/${route.page}`; };
  const direction = DIRECTIONS.find((d) => d.id === route.dir);
  const App = direction.App;

  return (
    <div className={`st st-${route.dir}`} data-mode={mode}>
      <div className="st-bar">
        <a className="st-bar-exit" href="#/settings" aria-label="Back to the app"><ArrowLeft size={15} /><span>App</span></a>
        <div className="st-bar-dirs" role="tablist" aria-label="Design">
          {DIRECTIONS.map((d) => (
            <button key={d.id} role="tab" aria-selected={d.id === route.dir} className={d.id === route.dir ? 'is-on' : ''} onClick={() => pick(d.id)}>
              {d.name}
            </button>
          ))}
        </div>
        <button className="st-bar-mode" onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')} aria-label={mode === 'dark' ? 'Switch to light' : 'Switch to dark'}>
          {mode === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>
      </div>

      <App key={route.dir} page={route.page} go={go} model={model} onAdd={(preset) => setAdding(preset ?? {})} />

      {adding && <AddSheet preset={adding} onClose={() => setAdding(null)} savedText={direction.saved} />}
    </div>
  );
}
