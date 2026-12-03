import { useCallback } from 'react';
import { fetchMetars } from '../api/metar';
import { fetchPlaceWeather, reverseGeocode, weatherText } from '../api/place';
import { AIRPORT_TYPE_LABEL, ensureSmall, loaded, nearestAirports, type Airport } from '../data/airports';
import { useAsync } from '../hooks/useAsync';
import { formatCoord } from '../lib/units';
import type { Aircraft } from '../types';
import { MetarBlock, NearbyTraffic, SunAndTime, WindsAloft, deg3, ftFromM, visText, windText } from './briefing';
import { CloseButton, Fact, Instrument, Note, Section, SectionTitle, useEscape } from './ui';
import { Flag } from './badges';
import { firLabel, useFir } from '../data/firs';

interface Props {
  lat: number;
  lon: number;
  source: 'map' | 'gps' | 'search';
  name?: string;
  aircraft: Aircraft[];
  onSelectAircraft: (icao24: string) => void;
  onSelectAirport: (a: Airport) => void;
  onClose: () => void;
}

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const CONTINENT: Record<string, string> = {
  AF: 'Africa',
  AN: 'Antarctica',
  AS: 'Asia',
  EU: 'Europe',
  NA: 'North America',
  OC: 'Oceania',
  SA: 'South America',
};

function capeText(j: number): string {
  if (j < 300) return `${nf.format(j)} J/kg · stable`;
  if (j < 1000) return `${nf.format(j)} J/kg · marginal instability`;
  if (j < 2500) return `${nf.format(j)} J/kg · moderate: thunderstorms possible`;
  return `${nf.format(j)} J/kg · high: strong thunderstorms possible`;
}

/** Briefing for any point on Earth: place, weather, winds aloft, airports and traffic nearby. */
export function PointPanel({ lat, lon, source, name, aircraft, onSelectAircraft, onSelectAirport, onClose }: Props) {
  const fir = useFir(lat, lon);
  useEscape(onClose);
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const place = useAsync(key, (signal) => reverseGeocode(lat, lon, signal));
  const wx = useAsync(key, (signal) => fetchPlaceWeather(lat, lon, signal));
  // Nearest airports need the small airfields too; then fetch METARs for the closest ones.
  const near = useAsync(key, async () => {
    await ensureSmall().catch(() => {});
    return nearestAirports(lat, lon, 8);
  });
  const metarKey = near?.status === 'done' ? key : null;
  const metars = useAsync(metarKey, async (signal) => {
    const list = near?.status === 'done' ? near.value : [];
    // Weather stations are mostly at bigger airports: ask for the nearest ones of any size.
    const big = nearestAirports(lat, lon, 8, { maxType: 1 });
    const ids = [...new Set([...list, ...big].map((n) => n.airport.icao))];
    const got = await fetchMetars(ids, signal);
    const withWx = [...list, ...big]
      .filter((n) => got.has(n.airport.icao.toUpperCase()))
      .sort((a, b) => a.distNm - b.distNm)[0];
    return withWx ? { n: withWx, metar: got.get(withWx.airport.icao.toUpperCase())! } : null;
  });

  const p = place?.status === 'done' ? place.value : null;
  const w = wx?.status === 'done' ? wx.value : null;
  const country = p?.countryCode ? loaded.countries[p.countryCode] : undefined;
  const select = useCallback((id: string) => onSelectAircraft(id), [onSelectAircraft]);

  const coords = `${formatCoord(lat, 'N', 'S')} ${formatCoord(lon, 'E', 'W')}`;
  const title =
    name ?? p?.locality ?? (p ? (p.country ?? 'Open water') : place?.status === 'error' ? 'Selected point' : 'Locating…');
  const sub = [name ? p?.locality : null, p?.region, p?.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', ');

  return (
    <aside className="panel glass" style={{ '--accent': '#4cc3ff' } as React.CSSProperties} aria-label="Location briefing">
      <header className="panel__head">
        <div>
          <div className="panel__eyebrow">
            <span className="dot dot--live" />
            {source === 'gps' ? 'YOUR LOCATION' : 'LOCATION BRIEFING'}
          </div>
          <h2 className="panel__callsign panel__callsign--place">{title}</h2>
          <div className="panel__sub">
            {p?.countryCode && <Flag cc={p.countryCode} title={p.country ?? undefined} />}{' '}
            {sub || coords}
          </div>
        </div>
        <CloseButton onClose={onClose} />
      </header>

      {wx?.status === 'loading' && <Note>Loading weather…</Note>}
      {wx?.status === 'error' && <Note>Weather unavailable right now ({wx.error})</Note>}
      {w && (
        <>
          <div className="instruments instruments--compact">
            <Instrument
              label="Wind"
              value={windText(w.windDir, w.windKt, null) ?? '—'}
              sub={w.gustKt != null && w.windKt != null && w.gustKt > w.windKt + 2 ? `gusts ${nf.format(w.gustKt)} kt` : 'surface (10 m)'}
            />
            <Instrument
              label="Visibility"
              value={w.visibilityM != null ? (w.visibilityM >= 10_000 ? '10+ km' : `${(w.visibilityM / 1000).toFixed(1)} km`) : '—'}
              sub={weatherText(w.weatherCode) ?? ' '}
            />
            <Instrument label="Cloud" value={w.cloudTotal != null ? `${w.cloudTotal}%` : '—'} sub={w.cloudLow != null ? `low ${w.cloudLow}%` : ' '} />
            <Instrument
              label="Temperature"
              value={w.tempC != null ? `${Math.round(w.tempC)} °C` : '—'}
              sub={w.dewC != null ? `dew point ${Math.round(w.dewC)} °C` : ' '}
            />
          </div>

          <Section title="Conditions (model)" icon="cloud">
            <Fact k="Weather" v={weatherText(w.weatherCode)} />
            <Fact k="Wind" v={windText(w.windDir, w.windKt, w.gustKt)} />
            <Fact k="Visibility" v={w.visibilityM != null ? visText(w.visibilityM / 1609) : null} />
            <Fact
              k="Cloud low / mid / high"
              v={w.cloudLow != null ? `${w.cloudLow}% / ${w.cloudMid ?? '—'}% / ${w.cloudHigh ?? '—'}%` : null}
            />
            <Fact k="Pressure (MSL)" v={w.pressureHpa != null ? `${nf.format(w.pressureHpa)} hPa` : null} />
            <Fact k="Humidity" v={w.humidity != null ? `${w.humidity}%` : null} />
            <Fact k="Precipitation" v={w.precipMm != null ? `${w.precipMm} mm/h` : null} />
            <Fact
              k="Freezing level"
              v={w.freezingLevelM != null ? `${nf.format(Math.round(ftFromM(w.freezingLevelM) / 100) * 100)} ft` : null}
            />
            <Fact k="Convection (CAPE)" v={w.cape != null ? capeText(w.cape) : null} />
            <Fact
              k="Icing risk"
              v={
                w.freezingLevelM != null && w.cloudTotal != null
                  ? w.freezingLevelM < 3000 && w.cloudTotal > 50
                    ? 'Possible in cloud above the freezing level'
                    : 'Low'
                  : null
              }
            />
          </Section>
          <WindsAloft wx={w} />
        </>
      )}

      {metars?.status === 'done' && metars.value && (
        <MetarBlock
          metar={metars.value.metar}
          title="Nearest weather report"
          distance={`${nf.format(metars.value.n.distNm)} NM ${deg3(metars.value.n.bearing)} · ${metars.value.n.airport.name}`}
        />
      )}

      {near?.status === 'done' && near.value.length > 0 && (
        <section className="section">
          <SectionTitle icon="building">Nearest airports</SectionTitle>
          <ul className="traffic">
            {near.value.map((n) => (
              <li key={n.airport.ident}>
                <button className="traffic__row traffic__row--ap" onClick={() => onSelectAirport(n.airport)}>
                  <i className={`ap-dot ap-dot--${n.airport.type}`} />
                  <span className="mono traffic__cs">{n.airport.iata || n.airport.icao}</span>
                  <span className="traffic__name">{n.airport.name}</span>
                  <span className="mono traffic__dist">
                    {n.distNm < 10 ? n.distNm.toFixed(1) : nf.format(n.distNm)} NM {deg3(n.bearing)}
                  </span>
                  <span className="traffic__type">{AIRPORT_TYPE_LABEL[n.airport.type].split(' ')[0]}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <NearbyTraffic aircraft={aircraft} lat={lat} lon={lon} radiusNm={25} title="Traffic overhead" onSelect={select} />

      {w && <SunAndTime wx={w} />}

      {country && (
        <Section title="Country" icon="globe">
          <Fact k="Country" v={<><Flag cc={country.code} /> {country.name}</>} />
          <Fact k="Continent" v={CONTINENT[country.continent] ?? country.continent} />
          <Fact k="Large / medium airports" v={`${country.counts[0]} / ${country.counts[1]}`} />
          <Fact k="Small airfields" v={nf.format(country.counts[2] + country.counts[3])} />
        </Section>
      )}

      <Section title="Position" icon="pin">
        <Fact k="Airspace (FIR)" v={fir ? `${fir.id} · ${firLabel(fir)}` : null} />
        <Fact k="Latitude" v={formatCoord(lat, 'N', 'S')} />
        <Fact k="Longitude" v={formatCoord(lon, 'E', 'W')} />
        <Fact k="Ground elevation" v={w?.elevationM != null ? `${nf.format(ftFromM(w.elevationM))} ft · ${nf.format(w.elevationM)} m` : null} />
      </Section>

      <div className="panel__credit">
        Model weather Open-Meteo · places BigDataCloud · METAR aviationweather.gov. Not for navigation.
      </div>
    </aside>
  );
}
