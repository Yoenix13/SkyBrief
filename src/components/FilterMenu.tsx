import { useEffect, useRef, useState } from 'react';
import { ALL_KINDS, DEFAULT_FILTER, KIND_LABEL, MAX_FT, activeFilters, type TrafficFilter } from '../lib/filters';
import { Icon } from './icons';

const KEY = 'skybrief:filter';

/** Traffic filter, remembered between visits. */
export function useTrafficFilter() {
  const [filter, setFilter] = useState<TrafficFilter>(() => {
    try {
      return { ...DEFAULT_FILTER, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    } catch {
      return DEFAULT_FILTER;
    }
  });
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(filter)), [filter]);
  return [filter, setFilter] as const;
}

const fl = (ft: number) => (ft >= MAX_FT ? 'no limit' : ft === 0 ? 'ground' : ft < 18_000 ? `${ft.toLocaleString('en-US')} ft` : `FL${ft / 100}`);

interface Props {
  filter: TrafficFilter;
  onChange: (f: TrafficFilter) => void;
  shown: number;
  total: number;
}

/** Toolbar button with a popover to narrow down the traffic on the map. */
export function FilterMenu({ filter, onChange, shown, total }: Props) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const active = activeFilters(filter);
  const set = <K extends keyof TrafficFilter>(k: K, v: TrafficFilter[K]) => onChange({ ...filter, [k]: v });

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <div className="tool-wrap" ref={wrap}>
      <button
        className={`tool ${active ? 'tool--on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Show only some of the traffic"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="filter" size={18} />
        <span>Filter</span>
        {active > 0 && <b className="tool__badge">{active}</b>}
      </button>
      {open && (
        <div className="wxmenu filtermenu glass" role="dialog" aria-label="Traffic filter">
          <div className="filtermenu__count">
            Showing <b>{shown.toLocaleString('en-US')}</b> of {total.toLocaleString('en-US')} aircraft
          </div>

          <label className="filtermenu__field">
            <span className="wxmenu__title">Callsign, registration or type</span>
            <input
              value={filter.text}
              onChange={(e) => set('text', e.target.value)}
              placeholder="e.g. BAW, EZY, A388, B77W, F-G"
              spellCheck={false}
            />
          </label>

          <div className="wxmenu__title">Altitude</div>
          <div className="range2">
            <input
              type="range"
              min={0}
              max={MAX_FT}
              step={1000}
              value={filter.minFt}
              aria-label="Lowest altitude"
              onChange={(e) => set('minFt', Math.min(+e.target.value, filter.maxFt - 1000))}
            />
            <input
              type="range"
              min={0}
              max={MAX_FT}
              step={1000}
              value={filter.maxFt}
              aria-label="Highest altitude"
              onChange={(e) => set('maxFt', Math.max(+e.target.value, filter.minFt + 1000))}
            />
          </div>
          <div className="range2__labels">
            <span>{fl(filter.minFt)}</span>
            <span>{fl(filter.maxFt)}</span>
          </div>

          <div className="wxmenu__title">Kind of aircraft</div>
          <div className="chips">
            {ALL_KINDS.map((k) => {
              const on = filter.kinds.includes(k);
              return (
                <button
                  key={k}
                  className={`chipbtn ${on ? 'chipbtn--on' : ''}`}
                  aria-pressed={on}
                  onClick={() => set('kinds', on ? filter.kinds.filter((x) => x !== k) : [...filter.kinds, k])}
                >
                  {KIND_LABEL[k]}
                </button>
              );
            })}
          </div>

          <div className="filtermenu__checks">
            <label>
              <input type="checkbox" checked={filter.ground} onChange={(e) => set('ground', e.target.checked)} /> On the ground
            </label>
            <label>
              <input type="checkbox" checked={filter.onlyMilitary} onChange={(e) => set('onlyMilitary', e.target.checked)} /> Military only
            </label>
            <label title="Squawk 7500 hijack, 7600 radio failure, 7700 general emergency">
              <input type="checkbox" checked={filter.onlyEmergency} onChange={(e) => set('onlyEmergency', e.target.checked)} /> Emergencies only
              (7500 / 7600 / 7700)
            </label>
          </div>

          {active > 0 && (
            <button className="wxmenu__off" onClick={() => onChange(DEFAULT_FILTER)}>
              Clear filters
            </button>
          )}
        </div>
      )}
    </div>
  );
}
