import { useEffect, type CSSProperties, type ReactNode } from 'react';
import type { Aircraft } from '../types';
import type { RouteState } from '../api/routes';
import { distanceNm } from '../api/routes';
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
  toKnots,
} from '../lib/units';

interface Props {
  aircraft: Aircraft;
  route: RouteState;
  /** False when the aircraft dropped out of the latest feed (out of range / no signal). */
  live: boolean;
  onClose: () => void;
}

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const deg = (v: number) => `${String(Math.round(v) % 360 || 360).padStart(3, '0')}°`;

/** Emitter categories (DO-260B), the common ones. */
const CATEGORY: Record<string, string> = {
  A1: 'Light (< 7 t)',
  A2: 'Small (7–34 t)',
  A3: 'Large (34–136 t)',
  A4: 'High-vortex large (B757)',
  A5: 'Heavy (> 136 t)',
  A6: 'High performance',
  A7: 'Rotorcraft',
  B1: 'Glider',
  B2: 'Lighter than air',
  B4: 'Ultralight',
  B6: 'UAV',
  C1: 'Surface emergency vehicle',
  C2: 'Surface service vehicle',
};

export function AircraftPanel({ aircraft: a, route, live, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const d = a.details ?? {};
  const accent = altitudeColor(a.baroAltitude, a.onGround);
  const fl = formatFlightLevel(a.baroAltitude, a.onGround);
  const emergency = a.squawk ? EMERGENCY_SQUAWKS[a.squawk] : undefined;
  const vs = a.verticalRate ?? 0;
  const trend = a.onGround || Math.abs(vs) < 0.5 ? 'level' : vs > 0 ? 'climb' : 'descend';
  const airline = route.status === 'done' ? route.route?.airline : null;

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
            {[airline, a.registration, a.typeCode].filter(Boolean).join(' · ') || a.icao24.toUpperCase()}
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

      <RouteCard aircraft={a} route={route} />

      <div className="instruments">
        <Instrument label="Altitude" value={formatAltitude(a.baroAltitude, a.onGround)} sub={fl ?? 'baro'} />
        <Instrument label="Ground speed" value={formatSpeed(a.velocity)} sub="GS" />
        <div className="instrument">
          <div className="instrument__label">Track</div>
          <div className="instrument__row">
            <div className="instrument__value">{formatHeading(a.track)}</div>
            <HeadingRose deg={a.track} />
          </div>
          <div className="instrument__sub">true{a.track != null ? ` · ${compassPoint(a.track)}` : ''}</div>
        </div>
        <Instrument
          label="Vertical speed"
          value={a.onGround ? '—' : formatVerticalRate(a.verticalRate)}
          sub={trend === 'climb' ? '▲ climbing' : trend === 'descend' ? '▼ descending' : '■ level'}
        />
      </div>

      <Section title="Altitude">
        <Fact k="Barometric" v={formatAltitude(a.baroAltitude, a.onGround)} />
        <Fact k="GPS (geometric)" v={a.geoAltitude != null ? formatAltitude(a.geoAltitude, false) : null} />
        <Fact k="Selected (MCP/FCU)" v={d.selectedAltitude != null ? `${nf.format(d.selectedAltitude)} ft` : null} />
        <Fact k="QNH set" v={d.qnh != null ? `${d.qnh.toFixed(1)} hPa` : null} />
      </Section>

      <Section title="Speed">
        <Fact k="Ground speed" v={formatSpeed(a.velocity)} />
        <Fact k="Indicated (IAS)" v={d.ias != null ? `${nf.format(d.ias)} kt` : null} />
        <Fact k="True (TAS)" v={d.tas != null ? `${nf.format(d.tas)} kt` : null} />
        <Fact k="Mach" v={d.mach != null ? `M ${d.mach.toFixed(3)}` : null} />
      </Section>

      <Section title="Direction">
        <Fact k="Track (true)" v={a.track != null ? deg(a.track) : null} />
        <Fact k="Heading (true)" v={d.trueHeading != null ? deg(d.trueHeading) : null} />
        <Fact k="Heading (magnetic)" v={d.magHeading != null ? deg(d.magHeading) : null} />
        <Fact k="Vertical speed" v={a.onGround ? null : formatVerticalRate(a.verticalRate)} />
      </Section>

      <Section title="Atmosphere">
        <Fact k="Wind" v={d.windDir != null && d.windSpeed != null ? `${deg(d.windDir)} / ${nf.format(d.windSpeed)} kt` : null} />
        <Fact k="Outside air temp" v={d.oat != null ? `${d.oat > 0 ? '+' : ''}${d.oat} °C` : null} />
        <Fact k="Total air temp" v={d.tat != null ? `${d.tat > 0 ? '+' : ''}${d.tat} °C` : null} />
      </Section>

      <Section title="Aircraft">
        <Fact k="Registration" v={a.registration} />
        <Fact k="Type" v={[a.typeCode, a.typeName].filter(Boolean).join(' · ') || null} />
        <Fact k="Category" v={d.category ? `${d.category} · ${CATEGORY[d.category] ?? 'other'}` : null} />
        <Fact k="ICAO address" v={a.icao24.toUpperCase()} />
        <Fact k="Squawk" v={a.squawk} />
        <Fact k="Country" v={a.originCountry || null} />
      </Section>

      <Section title="Position">
        <Fact k="Latitude" v={formatCoord(a.lat, 'N', 'S')} />
        <Fact k="Longitude" v={formatCoord(a.lon, 'E', 'W')} />
        <Fact k="Position source" v={a.positionSource} />
        <Fact k="Data source" v={a.dataSource} />
        <Fact k="Last contact" v={<Age unix={a.lastContact} />} />
      </Section>
    </aside>
  );
}

function RouteCard({ aircraft: a, route }: { aircraft: Aircraft; route: RouteState }) {
  if (route.status === 'none') return null;
  if (route.status === 'loading') return <div className="route route--muted">Looking up route…</div>;
  const r = route.route;
  if (!r) return <div className="route route--muted">Route unknown for this callsign</div>;

  const total = distanceNm(r.origin.lat, r.origin.lon, r.destination.lat, r.destination.lon);
  const toGo = distanceNm(a.lat, a.lon, r.destination.lat, r.destination.lon);
  const progress = total > 0 ? Math.min(1, Math.max(0, 1 - toGo / total)) : 0;
  const gs = a.velocity != null ? toKnots(a.velocity) : 0;
  const eta = !a.onGround && gs > 50 ? new Date(Date.now() + (toGo / gs) * 3_600_000) : null;

  return (
    <div className="route">
      <div className="route__ends">
        <Endpoint ap={r.origin} align="left" />
        <div className="route__plane" aria-hidden>
          ✈
        </div>
        <Endpoint ap={r.destination} align="right" />
      </div>
      <div className="route__bar" aria-label={`${Math.round(progress * 100)}% of the route flown`}>
        <span style={{ width: `${progress * 100}%` }} />
      </div>
      <div className="route__meta">
        <span>{nf.format(toGo)} NM to go</span>
        {eta && <span>Est. arrival ≈ {eta.toISOString().slice(11, 16)}Z</span>}
      </div>
      <div className="route__note">Usual route for this callsign · arrival estimated from current ground speed</div>
    </div>
  );
}

function Endpoint({ ap, align }: { ap: { icao: string; iata: string | null; city: string; name: string }; align: 'left' | 'right' }) {
  return (
    <div className={`route__end route__end--${align}`} title={ap.name}>
      <div className="route__code">{ap.iata ?? ap.icao}</div>
      <div className="route__city">{ap.city || ap.name}</div>
      <div className="route__icao">{ap.icao}</div>
    </div>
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

/** A titled group of rows; hidden entirely when none of its rows has a value. */
function Section({ title, children }: { title: string; children: ReactNode[] }) {
  const rows = children.filter((c) => {
    const v = (c as { props?: { v?: unknown } })?.props?.v;
    return v !== null && v !== undefined && v !== '' && v !== '—';
  });
  if (rows.length === 0) return null;
  return (
    <section className="section">
      <h3 className="section__title">{title}</h3>
      <dl className="facts">{rows}</dl>
    </section>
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
