import { useEffect, useState } from 'react';

export interface MapOptions {
  airports: boolean;
  weather: boolean;
  dayNight: boolean;
  liveMotion: boolean;
  labels: boolean;
}

const KEY = 'skybrief:options';
const DEFAULTS: MapOptions = { airports: true, weather: false, dayNight: false, liveMotion: true, labels: true };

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
  const toggle = (k: keyof MapOptions) => setOptions((o) => ({ ...o, [k]: !o[k] }));
  return { options, toggle };
}

interface Props {
  options: MapOptions;
  onToggle: (k: keyof MapOptions) => void;
  radarTime: number | null;
  onLocate: () => void;
  locating: 'idle' | 'busy' | 'error';
}

const BUTTONS: { key: keyof MapOptions; label: string; hint: string; icon: string }[] = [
  {
    key: 'airports',
    label: 'Airports',
    hint: 'Every airport in the world: big ones first, small airfields as you zoom in',
    icon: 'M12 3v18M5 9l7 3 7-3M8 19l4-1.5 4 1.5',
  },
  {
    key: 'weather',
    label: 'Weather',
    hint: 'Precipitation radar',
    icon: 'M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18zM9 21l1-2M13 21l1-2',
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
    key: 'labels',
    label: 'Labels',
    hint: 'Callsign labels when zoomed in',
    icon: 'M4 7h16M4 12h10M4 17h7',
  },
];

export function Toolbar({ options, onToggle, radarTime, onLocate, locating }: Props) {
  return (
    <div className="toolbar glass" role="toolbar" aria-label="Map options">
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
      {options.weather && radarTime && (
        <div className="tool__note">Radar {new Date(radarTime * 1000).toISOString().slice(11, 16)}Z</div>
      )}
    </div>
  );
}
