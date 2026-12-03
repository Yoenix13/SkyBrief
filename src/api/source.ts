import type { BBox } from '../types';
import { fetchStates, type FetchResult } from './opensky';
import { fetchAdsb } from './adsblol';

/**
 * Where live traffic comes from. Chosen at build time with VITE_DATA_SOURCE:
 *  - "opensky" (default): OpenSky Network. Works locally; OpenSky blocks cloud hosts.
 *  - "adsblol": adsb.lol. Used for the hosted site.
 */
export interface DataSource {
  attribution: string;
  /** Area to request for the visible map; null = whole world. */
  queryBox(view: BBox): BBox | null;
  fetch(box: BBox | null, signal?: AbortSignal): Promise<FetchResult>;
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
  queryBox(view) {
    const box = padded(view);
    // OpenSky charges the same for a huge box as for the globe, so go global when zoomed far out.
    const area = (box.lamax - box.lamin) * (box.lomax - box.lomin);
    return area > 400 * 6 ? null : box;
  },
  fetch: fetchStates,
};

const adsbLol: DataSource = {
  attribution: 'Data <a href="https://adsb.lol">adsb.lol</a> (ODbL)',
  queryBox: padded,
  fetch(box, signal) {
    return fetchAdsb(box ?? { lamin: -90, lamax: 90, lomin: -180, lomax: 180 }, signal);
  },
};

export const dataSource: DataSource =
  import.meta.env.VITE_DATA_SOURCE === 'adsblol' ? adsbLol : openSky;
