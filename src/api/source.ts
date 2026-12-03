import type { BBox } from '../types';
import { fetchStates, type FetchResult } from './opensky';
import { ADSB_FI, ADSB_LOL, fetchAdsb, fetchAdsbCircle } from './adsblol';

/**
 * Where live traffic comes from. Chosen at build time with VITE_DATA_SOURCE:
 *  - "opensky" (default): OpenSky Network. Works locally; OpenSky blocks cloud hosts.
 *  - "adsbfi": adsb.fi open data. 1 request/s per server, no daily cap: refreshes every 3 s.
 *    Personal, non-commercial use only, and must credit adsb.fi.
 *  - "adsblol": adsb.lol. About 500 requests/day per server, so it refreshes every 15 s.
 */
export interface DataSource {
  attribution: string;
  /** Poll interval in ms. */
  refreshMs: number;
  /** Area to request for the visible map; null = whole world. */
  queryBox(view: BBox): BBox | null;
  fetch(box: BBox | null, signal?: AbortSignal): Promise<FetchResult>;
  /**
   * Sources that answer for a circle around a point: the app covers the whole view with
   * several circles, one request every `gapMs`, instead of a single box.
   */
  circle?: {
    gapMs: number;
    fetch(lat: number, lon: number, radiusNm: number, signal?: AbortSignal): Promise<FetchResult>;
  };
}

/** Pad the visible area so small pans don't need a refetch. */
function padded(view: BBox): BBox {
  const latPad = (view.lamax - view.lamin) * 0.25;
  const lonPad = (view.lomax - view.lomin) * 0.25;
  return {
    lamin: Math.max(-90, view.lamin - latPad),
    lamax: Math.min(90, view.lamax + latPad),
    lomin: Math.max(-180, view.lomin - lonPad),
    lomax: Math.min(180, view.lomax + lonPad),
  };
}

const openSky: DataSource = {
  attribution: 'Data <a href="https://opensky-network.org">OpenSky Network</a>',
  refreshMs: 15_000,
  queryBox(view) {
    const box = padded(view);
    // OpenSky charges the same for a huge box as for the globe, so go global when zoomed far out.
    const area = (box.lamax - box.lamin) * (box.lomax - box.lomin);
    return area > 400 * 6 ? null : box;
  },
  fetch: fetchStates,
};

const WORLD: BBox = { lamin: -90, lamax: 90, lomin: -180, lomax: 180 };

const adsbLol: DataSource = {
  attribution: 'Data <a href="https://adsb.lol">adsb.lol</a> (ODbL)',
  refreshMs: 15_000,
  queryBox: padded,
  fetch: (box, signal) => fetchAdsb(ADSB_LOL, box ?? WORLD, signal),
  // ~500 requests a day: one circle every 15 s at most.
  circle: { gapMs: 15_000, fetch: (lat, lon, r, signal) => fetchAdsbCircle(ADSB_LOL, lat, lon, r, signal) },
};

const adsbFi: DataSource = {
  attribution: 'Data <a href="https://adsb.fi">adsb.fi</a>',
  refreshMs: 3_000,
  queryBox: padded,
  fetch: (box, signal) => fetchAdsb(ADSB_FI, box ?? WORLD, signal),
  // 1 request per second per IP: stay just under it.
  circle: { gapMs: 1_150, fetch: (lat, lon, r, signal) => fetchAdsbCircle(ADSB_FI, lat, lon, r, signal) },
};

const SOURCES: Record<string, DataSource> = { opensky: openSky, adsblol: adsbLol, adsbfi: adsbFi };

export const dataSource: DataSource = SOURCES[import.meta.env.VITE_DATA_SOURCE ?? ''] ?? openSky;
