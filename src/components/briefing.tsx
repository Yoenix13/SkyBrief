import { CATEGORY_COLOR, CATEGORY_HINT, ceilingFt, describeClouds, type Metar } from '../api/metar';
import { formatOffset, localTime, type PlaceWeather } from '../api/place';
import { bearing, distanceNm, type Runway } from '../data/airports';
import { useNow } from '../hooks/useNow';
import { altitudeColor, formatAltitude, formatFlightLevel, toKnots } from '../lib/units';
import type { Aircraft } from '../types';
import { Fact, Section, SectionTitle } from './ui';
import { AirlineLogo } from './badges';
import { airlineForCallsign } from '../data/reference';

/** Pieces shared by the airport and location briefings. */

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const deg3 = (v: number) => `${String(Math.round(v) % 360 || 360).padStart(3, '0')}°`;

export function windText(dir: number | null, kt: number | null, gust: number | null): string | null {
  if (kt == null) return null;
  if (kt < 1) return 'Calm';
  return `${dir == null ? 'VRB' : deg3(dir)} / ${nf.format(kt)} kt${gust != null && gust > kt + 2 ? ` G${nf.format(gust)}` : ''}`;
}

export function visText(sm: number | null): string | null {
  if (sm == null) return null;
  if (sm >= 10) return '10+ SM (≥ 10 km)';
  const km = sm * 1.609;
  return `${sm < 3 ? sm.toFixed(1) : nf.format(sm)} SM (${km < 5 ? km.toFixed(1) : nf.format(km)} km)`;
}

export const ftFromM = (m: number) => m * 3.28084;

/** Flight-category chip: VFR / MVFR / IFR / LIFR. */
export function CategoryChip({ metar }: { metar: Metar }) {
  if (!metar.category) return null;
  return (
    <span className="chip" style={{ '--chip': CATEGORY_COLOR[metar.category] } as React.CSSProperties} title={CATEGORY_HINT[metar.category]}>
      {metar.category}
    </span>
  );
}

function Age({ unix }: { unix: number }) {
  const now = useNow(30_000);
  const m = Math.max(0, Math.round((now / 1000 - unix) / 60));
  return <>{m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`}</>;
}

/** METAR (decoded + raw) and TAF for one station. */
export function MetarBlock({ metar, title = 'Weather (METAR)', distance }: { metar: Metar; title?: string; distance?: string }) {
  const ceil = ceilingFt(metar);
  return (
    <section className="section">
      <SectionTitle icon="doc">
        {title} <CategoryChip metar={metar} />
      </SectionTitle>
      <div className="wx-head">
        <span className="mono">{metar.station}</span>
        {distance && <span>{distance}</span>}
        <span>
          observed <Age unix={metar.obsTime} />
        </span>
      </div>
      <dl className="facts">
        <Fact k="Wind" v={windText(metar.windDir, metar.windKt, metar.gustKt)} />
        <Fact k="Visibility" v={visText(metar.visSm)} />
        {metar.weather && <Fact k="Weather" v={metar.weather} />}
        <Fact k="Clouds" v={describeClouds(metar) ?? 'No cloud reported'} />
        <Fact k="Ceiling" v={ceil != null ? `${nf.format(ceil)} ft` : 'None'} />
        {metar.tempC != null && (
          <Fact k="Temp / dew point" v={`${metar.tempC} °C / ${metar.dewC ?? '—'} °C`} />
        )}
        {metar.qnhHpa != null && (
          <Fact k="QNH" v={`${nf.format(metar.qnhHpa)} hPa · ${(metar.qnhHpa * 0.02953).toFixed(2)} inHg`} />
        )}
      </dl>
      <pre className="raw">{metar.raw}</pre>
      {metar.rawTaf && (
        <>
          <div className="raw__label">TAF</div>
          <pre className="raw">{metar.rawTaf.replace(/\s+(?=(?:BECMG|FM\d{6}|PROB\d{2})\b)|(?<!PROB\d{2})\s+(?=TEMPO\b)/g, '\n  ')}</pre>
        </>
      )}
    </section>
  );
}

// ---- runways and wind ------------------------------------------------------------------

/** Runway heading from its designator, e.g. "27R" → 270. */
const fromIdent = (id: string) => {
  const n = parseInt(id, 10);
  return Number.isFinite(n) && n >= 1 && n <= 36 ? n * 10 : null;
};

export interface RunwayWind {
  end: string;
  heading: number;
  head: number; // + headwind, − tailwind (kt)
  cross: number; // + from the right, − from the left (kt)
}

/** Wind components for every runway end; best (most headwind) first. */
export function runwayWinds(runways: Runway[], windDir: number | null, windKt: number | null): RunwayWind[] {
  if (windDir == null || windKt == null) return [];
  const out: RunwayWind[] = [];
  for (const r of runways) {
    const le = r.headingT ?? fromIdent(r.le);
    if (le == null) continue;
    for (const [end, hdg] of [
      [r.le, le],
      [r.he, (le + 180) % 360],
    ] as const) {
      if (!end) continue;
      const a = ((windDir - hdg) * Math.PI) / 180;
      out.push({ end, heading: hdg, head: windKt * Math.cos(a), cross: windKt * Math.sin(a) });
    }
  }
  return out.sort((x, y) => y.head - x.head);
}

const SURFACE: Record<string, string> = {
  ASP: 'Asphalt',
  ASPH: 'Asphalt',
  CON: 'Concrete',
  CONC: 'Concrete',
  GRS: 'Grass',
  GRASS: 'Grass',
  GRE: 'Gravel',
  GRVL: 'Gravel',
  GVL: 'Gravel',
  TURF: 'Turf',
  DIRT: 'Dirt',
  WATER: 'Water',
  BIT: 'Bitumen',
  PEM: 'Partially concrete',
};
export const surfaceText = (s: string) => SURFACE[s.toUpperCase()] ?? (s ? s.charAt(0) + s.slice(1).toLowerCase() : '');

export function RunwayWindCard({ winds, calm }: { winds: RunwayWind[]; calm: boolean }) {
  if (!winds.length) return null;
  const best = winds[0];
  const xw = Math.abs(best.cross);
  return (
    <div className="rwy-wind">
      <div className="rwy-wind__label">{calm ? 'Wind calm · any runway' : 'Best runway for the wind'}</div>
      <div className="rwy-wind__row">
        <span className="rwy-wind__end mono">RWY {best.end}</span>
        {!calm && (
          <span className="rwy-wind__comp mono">
            {best.head >= 0 ? `↓ ${nf.format(best.head)} kt head` : `↑ ${nf.format(-best.head)} kt tail`}
            {' · '}
            {xw < 1 ? 'no crosswind' : `${nf.format(xw)} kt cross from ${best.cross > 0 ? 'right' : 'left'}`}
          </span>
        )}
      </div>
      <div className="route__note">From the latest METAR; the runway in use is set by ATC.</div>
    </div>
  );
}

// ---- winds aloft, sun and time ---------------------------------------------------------

export function WindsAloft({ wx }: { wx: PlaceWeather }) {
  const rows = wx.aloft.filter((l) => l.kt != null);
  if (!rows.length) return null;
  return (
    <section className="section">
      <SectionTitle icon="wind">Winds aloft (model)</SectionTitle>
      <table className="aloft">
        <thead>
          <tr>
            <th>Level</th>
            <th>≈ Alt</th>
            <th>Wind</th>
            <th>Temp</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.level}>
              <td>{l.level}</td>
              <td>{l.altFt >= 18_000 ? `FL${l.altFt / 100}` : `${nf.format(l.altFt)} ft`}</td>
              <td>{windText(l.dir, l.kt, null)}</td>
              <td>{l.tempC != null ? `${Math.round(l.tempC)} °C` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function SunAndTime({ wx }: { wx: PlaceWeather }) {
  const now = useNow(30_000);
  const hm = (iso: string | null) => (iso ? iso.slice(11, 16) : null);
  return (
    <Section title="Time & daylight" icon="sun">
      <Fact k="Local time" v={`${localTime(wx.utcOffsetSec, now)} · ${formatOffset(wx.utcOffsetSec)}`} />
      <Fact k="Time zone" v={wx.timezone} />
      <Fact k="Sunrise / sunset" v={wx.sunrise && wx.sunset ? `${hm(wx.sunrise)} / ${hm(wx.sunset)} local` : null} />
      <Fact k="Daylight now" v={wx.isDay == null ? null : wx.isDay ? 'Day' : 'Night'} />
    </Section>
  );
}

// ---- nearby traffic --------------------------------------------------------------------

export function NearbyTraffic({
  aircraft,
  lat,
  lon,
  radiusNm,
  title,
  onSelect,
}: {
  aircraft: Aircraft[];
  lat: number;
  lon: number;
  radiusNm: number;
  title: string;
  onSelect: (icao24: string) => void;
}) {
  const near = aircraft
    .map((a) => ({ a, d: distanceNm(lat, lon, a.lat, a.lon) }))
    .filter((x) => x.d <= radiusNm)
    .sort((x, y) => x.d - y.d);
  const low = near.filter((x) => !x.a.onGround && x.a.baroAltitude != null && x.a.baroAltitude < 3048).length;
  const ground = near.filter((x) => x.a.onGround).length;
  return (
    <section className="section">
      <SectionTitle icon="radar">{title}</SectionTitle>
      <div className="wx-head">
        <span>
          {near.length} aircraft within {radiusNm} NM
        </span>
        {near.length > 0 && <span>{low} below 10,000 ft</span>}
        {ground > 0 && <span>{ground} on the ground</span>}
      </div>
      {near.length > 0 && (
        <ul className="traffic">
          {near.slice(0, 8).map(({ a, d }) => (
            <li key={a.icao24}>
              <button className="traffic__row" onClick={() => onSelect(a.icao24)}>
                <TrafficBadge a={a} />
                <span className="mono traffic__cs">{a.callsign ?? a.icao24.toUpperCase()}</span>
                <span className="traffic__type">{a.typeCode ?? ''}</span>
                <span className="mono">{formatFlightLevel(a.baroAltitude, a.onGround) ?? formatAltitude(a.baroAltitude, a.onGround)}</span>
                <span className="mono traffic__dist">
                  {d < 10 ? d.toFixed(1) : nf.format(d)} NM {deg3(bearing(lat, lon, a.lat, a.lon))}
                </span>
                <span className="mono traffic__gs">{a.velocity != null ? `${nf.format(toKnots(a.velocity))} kt` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Airline logo when the callsign belongs to a known airline, else an altitude-coloured dot. */
function TrafficBadge({ a }: { a: Aircraft }) {
  const al = airlineForCallsign(a.callsign);
  return (
    <span className="traffic__badge" style={{ borderColor: altitudeColor(a.baroAltitude, a.onGround) }}>
      {al ? (
        <AirlineLogo iata={al.iata} icao={al.icao} name={al.name} size={22} />
      ) : (
        <i style={{ background: altitudeColor(a.baroAltitude, a.onGround) }} />
      )}
    </span>
  );
}
