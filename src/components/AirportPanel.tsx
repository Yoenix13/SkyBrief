import { useCallback } from 'react';
import { fetchMetars } from '../api/metar';
import { fetchPlaceWeather } from '../api/place';
import { AIRPORT_TYPE_LABEL, loadAirportDetails, loaded, type Airport } from '../data/airports';
import { useAsync } from '../hooks/useAsync';
import { formatCoord } from '../lib/units';
import type { Aircraft } from '../types';
import {
  MetarBlock,
  NearbyTraffic,
  RunwayWindCard,
  SunAndTime,
  WindsAloft,
  runwayWinds,
  surfaceText,
  visText,
  windText,
} from './briefing';
import { ceilingFt } from '../api/metar';
import { CloseButton, Fact, Instrument, Note, Section, SectionTitle, useEscape } from './ui';
import { Flag } from './badges';
import { firLabel, useFir } from '../data/firs';

interface Props {
  airport: Airport;
  aircraft: Aircraft[];
  onSelectAircraft: (icao24: string) => void;
  /** Zoom the map in on the airport's ground layout (taxiways, stands). */
  onShowLayout?: () => void;
  onClose: () => void;
}

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const gustSub = (g: number | null, src: string) => (g != null ? `gusts ${nf.format(g)} kt · ${src}` : src);

/** Frequencies in a pilot-friendly order. */
const FREQ_ORDER = ['ATIS', 'AWOS', 'ASOS', 'CLD', 'DEL', 'GND', 'TWR', 'CTAF', 'UNIC', 'UNICOM', 'APP', 'DEP', 'CNTR', 'CTR', 'FSS', 'AFIS', 'RDO', 'A/D', 'A/G'];

export function AirportPanel({ airport: ap, aircraft, onSelectAircraft, onShowLayout, onClose }: Props) {
  useEscape(onClose);
  const fir = useFir(ap.lat, ap.lon);
  const key = ap.ident;
  const details = useAsync(key, () => loadAirportDetails(ap));
  const metars = useAsync(key, (signal) => fetchMetars([ap.icao], signal));
  const wx = useAsync(key, (signal) => fetchPlaceWeather(ap.lat, ap.lon, signal));

  const metar = metars?.status === 'done' ? (metars.value.get(ap.icao.toUpperCase()) ?? null) : null;
  const d = details?.status === 'done' ? details.value : null;
  const country = loaded.countries[ap.country];
  const winds = d && metar ? runwayWinds(d.runways, metar.windDir, metar.windKt) : [];
  const ceil = metar ? ceilingFt(metar) : null;
  const w = wx?.status === 'done' ? wx.value : null;

  const freqs = d
    ? [...d.frequencies].sort((a, b) => {
        const ia = FREQ_ORDER.indexOf(a.type.toUpperCase());
        const ib = FREQ_ORDER.indexOf(b.type.toUpperCase());
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.mhz - b.mhz;
      })
    : [];

  const select = useCallback((id: string) => onSelectAircraft(id), [onSelectAircraft]);

  return (
    <aside className="panel glass" style={{ '--accent': '#36e3c4' } as React.CSSProperties} aria-label="Airport details">
      <header className="panel__head">
        <div>
          <div className="panel__eyebrow">
            <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden>
              <path d="M12 3v18M5 9l7 3 7-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            {AIRPORT_TYPE_LABEL[ap.type].toUpperCase()}
            {ap.scheduled ? ' · AIRLINE SERVICE' : ''}
          </div>
          <h2 className="panel__callsign">
            {ap.icao}
            {ap.iata && <span className="panel__iata"> / {ap.iata}</span>}
          </h2>
          <div className="panel__name">{ap.name}</div>
          <div className="panel__sub">
            <Flag cc={ap.country} title={country?.name} /> {[ap.city, d?.region, country?.name].filter(Boolean).join(', ')}
          </div>
          {onShowLayout && (
            <button className="layout-btn" onClick={onShowLayout} title="Zoom in to the taxiways, aprons, gates and holding points (OpenStreetMap)">
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden>
                <path d="M4 20L20 4M4 12h7M13 12h7M12 4v7M12 13v7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
              Airport diagram
            </button>
          )}
        </div>
        <CloseButton onClose={onClose} />
      </header>

      <div className="instruments instruments--compact">
        <Instrument
          label="Wind"
          value={metar ? (windText(metar.windDir, metar.windKt, null) ?? '—') : w ? (windText(w.windDir, w.windKt, null) ?? '—') : '—'}
          sub={gustSub(metar ? metar.gustKt : w?.gustKt ?? null, metar ? 'METAR' : w ? 'model' : ' ')}
        />
        <Instrument
          label="Visibility"
          value={metar?.visSm != null ? (metar.visSm >= 10 ? '10+ SM' : `${metar.visSm < 3 ? metar.visSm.toFixed(1) : Math.round(metar.visSm)} SM`) : '—'}
          sub={metar?.category ?? ' '}
        />
        <Instrument label="Ceiling" value={metar ? (ceil != null ? `${nf.format(ceil)} ft` : 'None') : '—'} sub="BKN / OVC" />
        <Instrument
          label="Elevation"
          value={ap.elevFt != null ? `${nf.format(ap.elevFt)} ft` : '—'}
          sub={ap.elevFt != null ? `${nf.format(ap.elevFt * 0.3048)} m` : ' '}
        />
      </div>

      {d && metar && <RunwayWindCard winds={winds} calm={(metar.windKt ?? 0) < 1} />}

      {metars?.status === 'loading' && <Note>Loading METAR…</Note>}
      {metars?.status === 'error' && <Note>Weather report unavailable right now</Note>}
      {metars?.status === 'done' && !metar && (
        <Note>No METAR from {ap.icao}: this airfield doesn't publish weather reports. Model weather below.</Note>
      )}
      {metar && <MetarBlock metar={metar} />}

      {!metar && w && (
        <Section title="Weather (model)" icon="cloud">
          <Fact k="Wind" v={windText(w.windDir, w.windKt, w.gustKt)} />
          <Fact k="Visibility" v={w.visibilityM != null ? visText(w.visibilityM / 1609) : null} />
          <Fact k="Cloud cover" v={w.cloudTotal != null ? `${w.cloudTotal}%` : null} />
          <Fact k="Temperature" v={w.tempC != null ? `${w.tempC} °C` : null} />
          <Fact k="Pressure (MSL)" v={w.pressureHpa != null ? `${nf.format(w.pressureHpa)} hPa` : null} />
        </Section>
      )}

      {d && d.runways.length > 0 && (
        <section className="section">
          <SectionTitle icon="runway">Runways</SectionTitle>
          <ul className="rwys">
            {d.runways.map((r) => (
              <li key={`${r.le}/${r.he}`} className="rwy">
                <span className="rwy__id mono">
                  {r.le}
                  {r.he ? `/${r.he}` : ''}
                </span>
                <span className="rwy__dim mono">
                  {r.lengthFt ? `${nf.format(r.lengthFt)}${r.widthFt ? ` × ${nf.format(r.widthFt)}` : ''} ft` : ''}
                </span>
                <span className="rwy__meta">
                  {[surfaceText(r.surface), r.lighted ? 'lit' : ''].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {freqs.length > 0 && (
        <section className="section">
          <SectionTitle icon="radio">Frequencies</SectionTitle>
          <dl className="facts">
            {freqs.map((f, i) => (
              <Fact key={i} k={<><b className="freq__type">{f.type}</b> {f.description}</>} v={f.mhz.toFixed(3)} />
            ))}
          </dl>
        </section>
      )}

      <NearbyTraffic aircraft={aircraft} lat={ap.lat} lon={ap.lon} radiusNm={30} title="Traffic nearby" onSelect={select} />

      {w && <WindsAloft wx={w} />}
      {w && <SunAndTime wx={w} />}

      <Section title="Airport" icon="building">
        <Fact k="ICAO / GPS code" v={ap.icao} />
        <Fact k="IATA code" v={ap.iata || null} />
        <Fact k="Latitude" v={formatCoord(ap.lat, 'N', 'S')} />
        <Fact k="Longitude" v={formatCoord(ap.lon, 'E', 'W')} />
        <Fact k="Scheduled airline service" v={ap.scheduled ? 'Yes' : 'No'} />
        <Fact k="Airspace (FIR)" v={fir ? `${fir.id} · ${firLabel(fir)}` : null} />
        <Fact k="Country" v={<><Flag cc={ap.country} /> {country?.name ?? ap.country}</>} />
      </Section>

      <div className="links">
        {d?.wiki && (
          <a href={d.wiki} target="_blank" rel="noreferrer">
            Wikipedia ↗
          </a>
        )}
        {d?.web && (
          <a href={d.web} target="_blank" rel="noreferrer">
            Website ↗
          </a>
        )}
        <a href={`https://skyvector.com/airport/${encodeURIComponent(ap.icao)}`} target="_blank" rel="noreferrer">
          Charts (SkyVector) ↗
        </a>
        <a href={`https://ourairports.com/airports/${encodeURIComponent(ap.ident)}/`} target="_blank" rel="noreferrer">
          OurAirports ↗
        </a>
      </div>
      <div className="panel__credit">
        Airport data OurAirports · METAR/TAF aviationweather.gov · model weather Open-Meteo. Not for navigation.
      </div>
    </aside>
  );
}
