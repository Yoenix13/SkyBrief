import { useEffect, type CSSProperties, type ReactNode } from 'react';
import type { Aircraft } from '../types';
import { useNow } from '../hooks/useNow';
import {
  EMERGENCY_SQUAWKS,
  altitudeColor,
  compassPoint,
  formatAltitude,
  formatCoord,
  formatFlightLevel,
  formatHeading,
  formatSpeed,
  formatVerticalRate,
} from '../lib/units';

interface Props {
  aircraft: Aircraft;
  /** False when the aircraft dropped out of the latest feed (out of range / no signal). */
  live: boolean;
  onClose: () => void;
}

export function AircraftPanel({ aircraft: a, live, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const accent = altitudeColor(a.baroAltitude, a.onGround);
  const fl = formatFlightLevel(a.baroAltitude, a.onGround);
  const emergency = a.squawk ? EMERGENCY_SQUAWKS[a.squawk] : undefined;
  const vs = a.verticalRate ?? 0;
  const trend = a.onGround || Math.abs(vs) < 0.5 ? 'level' : vs > 0 ? 'climb' : 'descend';

  return (
    <aside className="panel glass" style={{ '--accent': accent } as CSSProperties} aria-label="Aircraft details">
      <header className="panel__head">
        <div>
          <div className="panel__eyebrow">
            <span className={`dot ${live ? 'dot--live' : 'dot--lost'}`} />
            {live ? 'TRACKING' : 'SIGNAL LOST'}
          </div>
          <h2 className="panel__callsign">{a.callsign ?? 'NO CALLSIGN'}</h2>
          <div className="panel__sub">
            <span className="mono">{a.icao24.toUpperCase()}</span>
            {[a.registration, a.typeCode, a.originCountry].filter(Boolean).map((part) => (
              <span key={part}>
                <span className="sep">·</span>
                {part}
              </span>
            ))}
          </div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close details (Esc)">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      {emergency && (
        <div className="alert" role="alert">
          SQUAWK {a.squawk} · {emergency}
        </div>
      )}

      <div className="instruments">
        <Instrument label="Altitude" value={formatAltitude(a.baroAltitude, a.onGround)} sub={fl ?? 'baro'} />
        <Instrument label="Ground speed" value={formatSpeed(a.velocity)} sub="GS" />
        <div className="instrument">
          <div className="instrument__label">Heading</div>
          <div className="instrument__row">
            <div className="instrument__value">{formatHeading(a.track)}</div>
            <HeadingRose deg={a.track} />
          </div>
          <div className="instrument__sub">
            true track{a.track != null ? ` · ${compassPoint(a.track)}` : ''}
          </div>
        </div>
        <Instrument
          label="Vertical speed"
          value={a.onGround ? '—' : formatVerticalRate(a.verticalRate)}
          sub={trend === 'climb' ? '▲ climbing' : trend === 'descend' ? '▼ descending' : '■ level'}
        />
      </div>

      <dl className="facts">
        <Fact k="Squawk" v={a.squawk ?? '—'} />
        <Fact k="GNSS alt" v={formatAltitude(a.geoAltitude, a.onGround)} />
        <Fact k="Position" v={`${formatCoord(a.lat, 'N', 'S')}  ${formatCoord(a.lon, 'E', 'W')}`} />
        <Fact k="Last contact" v={<Age unix={a.lastContact} />} />
      </dl>
    </aside>
  );
}

function Instrument({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="instrument">
      <div className="instrument__label">{label}</div>
      <div className="instrument__value">{value}</div>
      <div className="instrument__sub">{sub}</div>
    </div>
  );
}

function Fact({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="fact">
      <dt>{k}</dt>
      <dd className="mono">{v}</dd>
    </div>
  );
}

/** Ticks on its own so the rest of the panel doesn't re-render every second. */
function Age({ unix }: { unix: number }) {
  const now = useNow(1000);
  const s = Math.max(0, Math.round(now / 1000 - unix));
  return <>{s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ${s % 60}s ago`}</>;
}

function HeadingRose({ deg }: { deg: number | null }) {
  return (
    <svg className="rose" viewBox="0 0 40 40" width="40" height="40" aria-hidden>
      <circle cx="20" cy="20" r="18" fill="none" stroke="rgba(255,255,255,0.14)" />
      {[0, 90, 180, 270].map((t) => (
        <line key={t} x1="20" y1="3" x2="20" y2="7" stroke="rgba(255,255,255,0.35)" transform={`rotate(${t} 20 20)`} />
      ))}
      <text x="20" y="13" textAnchor="middle" fontSize="6" fill="rgba(255,255,255,0.55)">N</text>
      {deg != null && (
        <path d="M20 8 L24 24 L20 21 L16 24 Z" fill="var(--accent)" transform={`rotate(${deg} 20 20)`} />
      )}
    </svg>
  );
}
