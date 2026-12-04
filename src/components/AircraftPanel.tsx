import type { CSSProperties } from 'react';
import type { Aircraft } from '../types';
import type { RouteState } from '../api/routes';
import { distanceNm } from '../api/routes';
import type { Leg, Schedule, ScheduleState } from '../api/schedule';
import { TRAIL_MODES, setTrailColorMode, trailLegend, useTrailColorMode } from '../map/trailColors';
import { useNow } from '../hooks/useNow';
import { CloseButton, Fact, Instrument, Section, useEscape } from './ui';
import { AirlineLogo, Flag } from './badges';
import { airlineForCallsign, countryForAddress, radioCallsign, useReference } from '../data/reference';
import { loaded } from '../data/airports';
import { firLabel, useFir } from '../data/firs';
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
  schedule: ScheduleState;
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

export function AircraftPanel({ aircraft: a, route, schedule, live, onClose }: Props) {
  const fir = useFir(a.lat, a.lon);
  useEscape(onClose);

  const d = a.details ?? {};
  const accent = altitudeColor(a.baroAltitude, a.onGround);
  const fl = formatFlightLevel(a.baroAltitude, a.onGround);
  const emergency = a.squawk ? EMERGENCY_SQUAWKS[a.squawk] : undefined;
  const vs = a.verticalRate ?? 0;
  const trend = a.onGround || Math.abs(vs) < 0.5 ? 'level' : vs > 0 ? 'climb' : 'descend';
  useReference();
  const al = airlineForCallsign(a.callsign);
  const airline = (route.status === 'done' ? route.route?.airline : null) ?? al?.name ?? null;
  const regCc = countryForAddress(a.icao24);
  const regCountry = regCc ? (loaded.countries[regCc]?.name ?? regCc) : null;

  return (
    <aside className="panel glass" style={{ '--accent': accent } as CSSProperties} aria-label="Aircraft details">
      <header className="panel__head">
        <div className="panel__id">
          {al && <AirlineLogo iata={al.iata} icao={al.icao} name={al.name} size={46} />}
          <div>
          <div className="panel__eyebrow">
            <span className={`dot ${live ? 'dot--live' : 'dot--lost'}`} />
            {live ? 'TRACKING' : 'SIGNAL LOST'}
            {a.military && <span className="badge badge--mil">MILITARY</span>}
          </div>
          <h2 className="panel__callsign">{a.callsign ?? 'NO CALLSIGN'}</h2>
          <div className="panel__sub">
            {regCc && <Flag cc={regCc} title={regCountry ? `Registered in ${regCountry}` : undefined} />}{' '}
            {[airline, a.registration, a.typeCode].filter(Boolean).join(' · ') || a.icao24.toUpperCase()}
          </div>
          </div>
        </div>
        <CloseButton onClose={onClose} />
      </header>

      {emergency && (
        <div className="alert" role="alert">
          SQUAWK {a.squawk} · {emergency}
        </div>
      )}

      <RouteCard aircraft={a} route={route} schedule={schedule.status === 'done' ? schedule.schedule : null} />
      {schedule.status === 'loading' && <div className="route route--muted">Looking up schedule…</div>}
      {schedule.status === 'done' && schedule.schedule && <ScheduleCard s={schedule.schedule} />}
      <TrailKey />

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

      <Section title="Altitude" icon="altitude">
        <Fact k="Barometric" v={formatAltitude(a.baroAltitude, a.onGround)} />
        <Fact k="GPS (geometric)" v={a.geoAltitude != null ? formatAltitude(a.geoAltitude, false) : null} />
        <Fact k="Selected (MCP/FCU)" v={d.selectedAltitude != null ? `${nf.format(d.selectedAltitude)} ft` : null} />
        <Fact k="QNH set" v={d.qnh != null ? `${d.qnh.toFixed(1)} hPa` : null} />
      </Section>

      <Section title="Speed" icon="speed">
        <Fact k="Ground speed" v={formatSpeed(a.velocity)} />
        <Fact k="Indicated (IAS)" v={d.ias != null ? `${nf.format(d.ias)} kt` : null} />
        <Fact k="True (TAS)" v={d.tas != null ? `${nf.format(d.tas)} kt` : null} />
        <Fact k="Mach" v={d.mach != null ? `M ${d.mach.toFixed(3)}` : null} />
      </Section>

      <Section title="Direction" icon="compass">
        <Fact k="Track (true)" v={a.track != null ? deg(a.track) : null} />
        <Fact k="Heading (true)" v={d.trueHeading != null ? deg(d.trueHeading) : null} />
        <Fact k="Heading (magnetic)" v={d.magHeading != null ? deg(d.magHeading) : null} />
        <Fact k="Vertical speed" v={a.onGround ? null : formatVerticalRate(a.verticalRate)} />
      </Section>

      <Section title="Atmosphere" icon="wind">
        <Fact k="Wind" v={d.windDir != null && d.windSpeed != null ? `${deg(d.windDir)} / ${nf.format(d.windSpeed)} kt` : null} />
        <Fact k="Outside air temp" v={d.oat != null ? `${d.oat > 0 ? '+' : ''}${d.oat} °C` : null} />
        <Fact k="Total air temp" v={d.tat != null ? `${d.tat > 0 ? '+' : ''}${d.tat} °C` : null} />
      </Section>

      <Section title="Aircraft" icon="plane">
        <Fact k="Registration" v={a.registration} />
        <Fact k="Type" v={[a.typeCode, a.typeName].filter(Boolean).join(' · ') || null} />
        <Fact k="Category" v={d.category ? `${d.category} · ${CATEGORY[d.category] ?? 'other'}` : null} />
        <Fact k="ICAO address" v={a.icao24.toUpperCase()} />
        <Fact k="Squawk" v={a.squawk} />
        <Fact k="Registered in" v={regCc ? <><Flag cc={regCc} /> {regCountry}</> : a.originCountry || null} />
        <Fact k="Military" v={a.military ? 'Yes' : null} />
      </Section>

      <Section title="Operator" icon="building">
        <Fact k="Airline" v={al ? <><AirlineLogo iata={al.iata} icao={al.icao} name={al.name} size={18} /> {al.name}</> : airline} />
        <Fact k="Radio callsign" v={radioCallsign(a.callsign)} />
        <Fact k="Airline codes" v={al ? [al.icao, al.iata].filter(Boolean).join(' / ') : null} />
        <Fact k="Airline country" v={al?.country || null} />
      </Section>

      <Section title="Position" icon="pin">
        <Fact k="Airspace (FIR)" v={fir ? `${fir.id} · ${firLabel(fir)}` : null} />
        <Fact
          k="Airspace level"
          v={a.onGround || a.baroAltitude == null ? null : a.baroAltitude > 7468 ? 'Upper (UIR, usually above FL245)' : 'Lower (FIR)'}
        />
        <Fact k="Latitude" v={formatCoord(a.lat, 'N', 'S')} />
        <Fact k="Longitude" v={formatCoord(a.lon, 'E', 'W')} />
        <Fact k="Position source" v={a.positionSource} />
        <Fact k="Data source" v={a.dataSource} />
        <Fact k="Last contact" v={<Age unix={a.lastContact} />} />
      </Section>
    </aside>
  );
}

function RouteCard({ aircraft: a, route, schedule }: { aircraft: Aircraft; route: RouteState; schedule: Schedule | null }) {
  if (route.status === 'none') return null;
  if (route.status === 'loading') return <div className="route route--muted">Looking up route…</div>;
  const r = route.route;
  if (!r) return <div className="route route--muted">Route unknown for this callsign</div>;

  const total = distanceNm(r.origin.lat, r.origin.lon, r.destination.lat, r.destination.lon);
  const toGo = distanceNm(a.lat, a.lon, r.destination.lat, r.destination.lon);
  const progress = total > 0 ? Math.min(1, Math.max(0, 1 - toGo / total)) : 0;
  const gs = a.velocity != null ? toKnots(a.velocity) : 0;
  const fromSchedule = r.source === 'schedule';
  // The airline's own estimate when it has one; else from distance to go and ground speed.
  const airlineEta = fromSchedule ? (schedule?.arr.actual ?? schedule?.arr.estimated ?? null) : null;
  const eta = airlineEta != null ? new Date(airlineEta * 1000) : !a.onGround && gs > 50 ? new Date(Date.now() + (toGo / gs) * 3_600_000) : null;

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
        {eta && (
          <span>
            {schedule?.arr.actual != null && fromSchedule ? 'Landed' : 'Est. arrival'} {airlineEta != null ? '' : '≈ '}
            {eta.toISOString().slice(11, 16)}Z
          </span>
        )}
      </div>
      <div className="route__note">
        {fromSchedule
          ? "Today's flight from the airline schedule (AirLabs)"
          : 'Usual route for this callsign · arrival estimated from current ground speed'}
      </div>
    </div>
  );
}

/** What the trail colour means, with a switch between altitude, speed and climb / descent. */
function TrailKey() {
  const mode = useTrailColorMode();
  const { items, unit } = trailLegend(mode);
  return (
    <div className="trailkey" aria-label="Trail colour">
      <div className="trailkey__head">
        <span className="trailkey__title">Trail colour</span>
        <div className="trailkey__modes" role="radiogroup" aria-label="Colour the trail by">
          {TRAIL_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              className={mode === m.id ? 'on' : ''}
              title={m.hint}
              onClick={() => setTrailColorMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <div className="trailkey__scale">
        {items.map((i) => (
          <span key={i.label}>
            <i style={{ background: i.color }} />
            {i.label}
          </span>
        ))}
        {unit && <em>{unit}</em>}
      </div>
      <div className="route__note">Recorded since you opened SkyBrief · the line to the airports is the route</div>
    </div>
  );
}

const STATUS: Record<string, string> = {
  scheduled: 'Scheduled',
  'en-route': 'En route',
  active: 'En route',
  landed: 'Landed',
  cancelled: 'Cancelled',
  diverted: 'Diverted',
  incident: 'Incident',
};

const zulu = (t: number) => `${new Date(t * 1000).toISOString().slice(11, 16)}Z`;

/** Minutes late (positive) or early (negative) for one end of the flight. */
function legDelay(l: Leg): number | null {
  const best = l.actual ?? l.estimated;
  if (best != null && l.scheduled != null) return Math.round((best - l.scheduled) / 60);
  return l.delay;
}

/** Departure and arrival times (scheduled, estimated, actual), delays, terminal and gate. */
function ScheduleCard({ s }: { s: Schedule }) {
  const late = Math.max(legDelay(s.dep) ?? 0, legDelay(s.arr) ?? 0);
  const status = s.status ? (STATUS[s.status] ?? s.status) : null;
  const tone = s.status === 'cancelled' || s.status === 'diverted' ? 'bad' : late >= 15 ? 'late' : 'ok';
  return (
    <div className="sched" aria-label="Flight schedule">
      <div className="sched__head">
        <span className="sched__title">Schedule{s.flightIata ? ` · ${s.flightIata}` : ''}</span>
        {status && <span className={`sched__status sched__status--${tone}`}>{late >= 15 && tone !== 'bad' ? `Delayed ${late} min` : status}</span>}
      </div>
      <div className="sched__legs">
        <LegTimes label="Departure" leg={s.dep} kind="dep" />
        <LegTimes label="Arrival" leg={s.arr} kind="arr" />
      </div>
      <div className="route__note">Airline schedule via AirLabs · times in UTC (Z)</div>
    </div>
  );
}

function LegTimes({ label, leg: l, kind }: { label: string; leg: Leg; kind: 'dep' | 'arr' }) {
  const shown = l.actual ?? l.estimated ?? l.scheduled;
  const tag = l.actual != null ? (kind === 'dep' ? 'departed' : 'landed') : l.estimated != null ? 'estimated' : 'scheduled';
  const d = legDelay(l);
  const where = [l.terminal && `T${l.terminal}`, l.gate && `Gate ${l.gate}`, l.baggage && `Belt ${l.baggage}`].filter(Boolean);
  return (
    <div className={`sched__leg sched__leg--${kind}`}>
      <div className="sched__label">
        {label}
        {(l.iata ?? l.icao) && <b> {l.iata ?? l.icao}</b>}
      </div>
      <div className="sched__time">{shown != null ? zulu(shown) : '—'}</div>
      <div className="sched__tag">
        {tag}
        {d != null && shown !== l.scheduled && (
          <span className={`sched__delay ${d >= 15 ? 'sched__delay--late' : d > 0 ? 'sched__delay--slight' : 'sched__delay--ok'}`}>
            {d > 0 ? `+${d} min` : d < 0 ? `${-d} min early` : 'on time'}
          </span>
        )}
      </div>
      {l.scheduled != null && shown !== l.scheduled && (
        <div className="sched__sub">
          sched. {zulu(l.scheduled)}
          {l.scheduledLocal && ` · ${l.scheduledLocal} local`}
        </div>
      )}
      {l.scheduled != null && shown === l.scheduled && l.scheduledLocal && <div className="sched__sub">{l.scheduledLocal} local</div>}
      {where.length > 0 && <div className="sched__where">{where.join(' · ')}</div>}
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
