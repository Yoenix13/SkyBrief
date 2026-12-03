import { useState } from 'react';
import {
  CATEGORY_COLORS,
  CATEGORY_NAMES,
  CATEGORY_TEXT,
  LEVELS,
  SIGMET_COLORS,
  SIGMET_NAMES,
  gradientCss,
  modeInfo,
  type WxLevel,
  type WxMode,
} from '../weather/modes';
import { useWx } from '../weather/store';
import { Icon } from './icons';

interface Props {
  mode: WxMode;
  level: WxLevel;
  onLevel: (l: WxLevel) => void;
  onClose: () => void;
}

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const RADAR = '#9be27a 0%, #2fa84a 22%, #f1d33b 45%, #ee7a1f 65%, #d0202f 82%, #d23fd8 100%';
const SIGMET_KEYS = ['TS', 'TURB', 'ICE', 'VA', 'MTW', 'TC'];

/** Explains the weather map on screen: what the colours mean, units, levels and source. */
export function WeatherLegend({ mode, level, onLevel, onClose }: Props) {
  const wx = useWx();
  const [more, setMore] = useState(false);
  const info = modeInfo(mode);
  if (!info) return null;
  const f = info.field;
  const time = wx.time ? new Date(wx.time * 1000).toISOString().slice(11, 16) + 'Z' : null;

  return (
    <section className="wxlegend glass" aria-label={`${info.label} legend`}>
      <header className="wxlegend__head">
        <Icon name={info.icon} size={15} />
        <h3>{info.label}</h3>
        <span className="wxlegend__kind">{info.group === 'Observed' ? 'observed' : 'model'}</span>
        <button className="wxlegend__close" onClick={onClose} aria-label="Turn weather off" title="Turn weather off">
          ×
        </button>
      </header>

      <p className="wxlegend__explain">{info.explain}</p>
      {more && <p className="wxlegend__why">✈ {info.why}</p>}
      <button className="wxlegend__more" onClick={() => setMore((m) => !m)}>
        {more ? 'Less' : 'Why it matters'}
      </button>

      {f && (
        <div className="wxlegend__scale">
          <div className="wxlegend__bar" style={{ background: gradientCss(f.stops) }} />
          <div className="wxlegend__ticks">
            {f.ticks.map((t) => {
              const lo = f.stops[0][0];
              const hi = f.stops[f.stops.length - 1][0];
              return (
                <span key={t} style={{ left: `${((t - lo) / (hi - lo)) * 100}%` }}>
                  {f.format(t)}
                </span>
              );
            })}
          </div>
          <div className="wxlegend__unit">{f.unit}</div>
        </div>
      )}
      {mode === 'radar' && (
        <div className="wxlegend__scale">
          <div className="wxlegend__bar" style={{ background: `linear-gradient(90deg, ${RADAR})` }} />
          <div className="wxlegend__words">
            <span>Light</span>
            <span>Moderate</span>
            <span>Heavy</span>
            <span>Extreme</span>
          </div>
        </div>
      )}
      {mode === 'categories' && (
        <ul className="wxlegend__keys">
          {CATEGORY_NAMES.map((n, i) => (
            <li key={n} title={CATEGORY_TEXT[i]}>
              <i style={{ background: CATEGORY_COLORS[i] }} />
              <b>{n}</b> {CATEGORY_TEXT[i].split(': ')[1]}
            </li>
          ))}
        </ul>
      )}
      {mode === 'sigmets' && (
        <ul className="wxlegend__keys wxlegend__keys--grid">
          {SIGMET_KEYS.map((k) => (
            <li key={k}>
              <i style={{ background: SIGMET_COLORS[k] }} />
              <b>{k}</b> {SIGMET_NAMES[k]}
            </li>
          ))}
        </ul>
      )}

      {info.levels && (
        <div className="seg seg--levels" role="radiogroup" aria-label="Flight level">
          {LEVELS.map((l) => (
            <button
              key={String(l.id)}
              role="radio"
              aria-checked={level === l.id}
              title={l.hint}
              className={`seg__btn ${level === l.id ? 'seg__btn--on' : ''}`}
              onClick={() => onLevel(l.id)}
            >
              {l.label}
            </button>
          ))}
        </div>
      )}

      <div className="wxlegend__hover" aria-live="off">
        {wx.hover ?? (mode === 'radar' ? 'Coloured areas: precipitation now' : 'Point at the map to read a value')}
      </div>

      <footer className="wxlegend__foot">
        {wx.status === 'loading' && <span className="wxlegend__busy">Loading…</span>}
        {wx.status === 'error' && <span className="wxlegend__err">{wx.message}</span>}
        <span>
          {info.source}
          {wx.count != null && mode === 'categories' ? ` · ${nf.format(wx.count)} stations` : ''}
          {wx.count != null && mode === 'sigmets' ? ` · ${wx.count} in force` : ''}
          {time ? ` · ${mode === 'categories' ? 'latest' : info.group === 'Observed' ? 'as of' : 'valid'} ${time}` : ''}
        </span>
      </footer>
    </section>
  );
}
