import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MODES, levelLabel, modeInfo, type WxLevel, type WxMode } from '../weather/modes';
import type { BasemapKind } from '../map/basemap';
import { Icon } from './icons';

export interface MapOptions {
  airports: boolean;
  dayNight: boolean;
  liveMotion: boolean;
  labels: boolean;
  trails: boolean;
  firs: boolean;
  wx: WxMode;
  wxLevel: WxLevel;
  basemap: BasemapKind;
}

type Toggle = 'airports' | 'dayNight' | 'liveMotion' | 'labels' | 'trails' | 'firs';

const KEY = 'skybrief:options';
const DEFAULTS: MapOptions = {
  airports: true,
  dayNight: false,
  liveMotion: true,
  labels: true,
  trails: false,
  firs: false,
  wx: 'off',
  wxLevel: 'sfc',
  basemap: 'dark',
};

/** Map options, remembered between visits. */
export function useMapOptions() {
  const [options, setOptions] = useState<MapOptions>(() => {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    } catch {
      return DEFAULTS;
    }
  });
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(options)), [options]);
  const toggle = (k: Toggle) => setOptions((o) => ({ ...o, [k]: !o[k] }));
  const set = <K extends keyof MapOptions>(k: K, v: MapOptions[K]) => setOptions((o) => ({ ...o, [k]: v }));
  return { options, toggle, set };
}

interface Props {
  options: MapOptions;
  onToggle: (k: Toggle) => void;
  onSet: <K extends keyof MapOptions>(k: K, v: MapOptions[K]) => void;
  onLocate: () => void;
  locating: 'idle' | 'busy' | 'error';
  /** Extra tools after the weather menu (the traffic filter). */
  children?: ReactNode;
}

const BUTTONS: { key: Toggle; label: string; hint: string; icon: string }[] = [
  {
    key: 'airports',
    label: 'Airports',
    hint: 'Every airport in the world: big ones first, small airfields as you zoom in',
    icon: 'M12 3v18M5 9l7 3 7-3M8 19l4-1.5 4 1.5',
  },
  {
    key: 'dayNight',
    label: 'Day/Night',
    hint: 'Shade the part of the world where the sun is down',
    icon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  },
  {
    key: 'liveMotion',
    label: 'Live',
    hint: 'Move aircraft smoothly between updates',
    icon: 'M3 12h4l3-7 4 14 3-7h4',
  },
  {
    key: 'trails',
    label: 'Trails',
    hint: 'Where every aircraft has flown since you opened the map (the selected one always shows its trail)',
    icon: 'M4 19c3-1 4-4 6-7s4-4 6-4M16 8l4-4M18 4h2v2',
  },
  {
    key: 'labels',
    label: 'Labels',
    hint: 'Callsign labels when zoomed in',
    icon: 'M4 7h16M4 12h10M4 17h7',
  },
];

const CLOUD = 'M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18zM9 21l1-2M13 21l1-2';

export function Toolbar({ options, onToggle, onSet, onLocate, locating, children }: Props) {
  const [menu, setMenu] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !wrap.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [menu]);
  const info = modeInfo(options.wx);
  return (
    <div className="toolbar glass" role="toolbar" aria-label="Map options">
      <div className="tool-wrap" ref={wrap}>
        <button
          className={`tool ${info || options.basemap !== 'dark' || options.firs ? 'tool--on' : ''}`}
          aria-haspopup="menu"
          aria-expanded={menu}
          title="Weather maps, airspace and map style"
          onClick={() => setMenu((m) => !m)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
            <path d={CLOUD} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{info ? `${info.label}${info.levels ? ` ${levelLabel(options.wxLevel)}` : ''}` : 'Weather'}</span>
          <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden className="tool__caret">
            <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
        {menu && (
          <div className="wxmenu glass" role="menu" aria-label="Weather maps">
            {(['Observed', 'Forecast model'] as const).map((group) => (
              <div key={group} className="wxmenu__group">
                <div className="wxmenu__title">
                  {group === 'Observed' ? 'Observed · real measurements' : 'Forecast model · whole world'}
                </div>
                {MODES.filter((m) => m.group === group).map((m) => (
                  <button
                    key={m.id}
                    role="menuitemradio"
                    aria-checked={options.wx === m.id}
                    className={`wxmenu__item ${options.wx === m.id ? 'wxmenu__item--on' : ''}`}
                    onClick={() => {
                      onSet('wx', options.wx === m.id ? 'off' : m.id);
                      setMenu(false);
                    }}
                  >
                    <Icon name={m.icon} size={16} />
                    <span className="wxmenu__label">{m.label}</span>
                    <span className="wxmenu__short">{m.short}</span>
                  </button>
                ))}
              </div>
            ))}
            {options.wx !== 'off' && (
              <button className="wxmenu__off" onClick={() => (onSet('wx', 'off'), setMenu(false))}>
                Turn weather off
              </button>
            )}
            <div className="wxmenu__group">
              <div className="wxmenu__title">Airspace</div>
              <button
                role="menuitemcheckbox"
                aria-checked={options.firs}
                className={`wxmenu__item ${options.firs ? 'wxmenu__item--on' : ''}`}
                onClick={() => onToggle('firs')}
              >
                <Icon name="shield" size={16} />
                <span className="wxmenu__label">FIR boundaries</span>
                <span className="wxmenu__short">Which air traffic control centre covers each region</span>
              </button>
            </div>
            <div className="wxmenu__group">
              <div className="wxmenu__title">Map style</div>
              <div className="seg" role="radiogroup" aria-label="Map style">
                {(
                  [
                    ['dark', 'Dark'],
                    ['satellite', 'Satellite'],
                    ['terrain', 'Terrain'],
                  ] as const
                ).map(([k, label]) => (
                  <button key={k} role="radio" aria-checked={options.basemap === k} className={`seg__btn ${options.basemap === k ? 'seg__btn--on' : ''}`} onClick={() => onSet('basemap', k)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
      {children}
      {BUTTONS.map((b) => (
        <button
          key={b.key}
          className={`tool ${options[b.key] ? 'tool--on' : ''}`}
          aria-pressed={options[b.key]}
          title={b.hint}
          onClick={() => onToggle(b.key)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
            <path d={b.icon} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{b.label}</span>
        </button>
      ))}
      <button
        className={`tool ${locating === 'busy' ? 'tool--busy' : ''} ${locating === 'error' ? 'tool--error' : ''}`}
        title={locating === 'error' ? 'Location unavailable: allow location access in your browser' : 'Go to my current location'}
        onClick={onLocate}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
          <path
            d="M12 2v3M12 19v3M2 12h3M19 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        <span>{locating === 'busy' ? 'Locating…' : 'Locate me'}</span>
      </button>
    </div>
  );
}
