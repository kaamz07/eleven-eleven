// The indicator menu in the dock: four switches, remembered between visits.
// The page only chooses which ones; the chart library does the maths and the drawing.
import type { Indicator } from '../src/index.ts';

const CHOICES: { id: string; label: string; note: string; make: Indicator }[] = [
  { id: 'ma20', label: 'Moving average', note: '20 candles', make: { kind: 'sma', period: 20 } },
  { id: 'ema50', label: 'Exponential average', note: '50 candles', make: { kind: 'ema', period: 50 } },
  { id: 'bb20', label: 'Bollinger bands', note: '20 candles, 2 deviations', make: { kind: 'bollinger', period: 20, width: 2 } },
  { id: 'rsi14', label: 'RSI', note: '14 candles, own strip', make: { kind: 'rsi', period: 14 } },
];
const KEY = 'eleven-eleven-indicators';

export function initIndicators(wrap: HTMLElement, toggle: HTMLButtonElement, list: HTMLElement, changed: () => void): { current(): Indicator[] } {
  let on = new Set<string>();
  try { on = new Set((JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]).filter((id) => CHOICES.some((c) => c.id === id))); } catch { /* start with none */ }

  const open = (v: boolean) => { toggle.setAttribute('aria-expanded', String(v)); };
  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
  const mark = () => {
    toggle.classList.toggle('has', on.size > 0);
    toggle.dataset.count = on.size ? String(on.size) : '';
    for (const b of Array.from(list.querySelectorAll<HTMLButtonElement>('button'))) b.setAttribute('aria-checked', String(on.has(b.dataset.id!)));
  };

  for (const c of CHOICES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitemcheckbox');
    b.dataset.id = c.id;
    const name = document.createElement('span'); name.textContent = c.label;
    const note = document.createElement('small'); note.textContent = c.note;
    const sw = document.createElement('i'); sw.setAttribute('aria-hidden', 'true');
    b.append(name, note, sw);
    b.addEventListener('click', () => {
      if (on.has(c.id)) on.delete(c.id); else on.add(c.id);
      try { localStorage.setItem(KEY, JSON.stringify([...on])); } catch { /* private mode: just do not remember */ }
      mark();
      changed();
    });
    list.append(b);
  }
  toggle.addEventListener('click', () => open(!isOpen()));
  document.addEventListener('pointerdown', (e) => { if (isOpen() && !wrap.contains(e.target as Node)) open(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) { open(false); toggle.focus(); } });
  mark();

  return { current: () => CHOICES.filter((c) => on.has(c.id)).map((c) => c.make) };
}
