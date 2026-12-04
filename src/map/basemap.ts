import L from 'leaflet';
import { dataSource } from '../api/source';

/**
 * Dark basemap with no API key needed.
 *
 *  1. VITE_TILE_URL (+ VITE_TILE_ATTRIBUTION), if set: use your own tile provider.
 *  2. Otherwise Esri's World Dark Gray Canvas (base + labels).
 *  3. If the chosen tiles fail to load at all, switch to OpenStreetMap tiles, darkened
 *     with a CSS filter (the `.basemap-inverted` class on the map container).
 */

const DATA = dataSource.attribution;
const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';

function primaryLayers(): L.TileLayer[] {
  const customUrl = import.meta.env.VITE_TILE_URL as string | undefined;
  if (customUrl) {
    const attribution = (import.meta.env.VITE_TILE_ATTRIBUTION as string | undefined) ?? '';
    return [L.tileLayer(customUrl, { maxZoom: 19, attribution: [attribution, DATA].filter(Boolean).join(' · ') })];
  }
  return [
    L.tileLayer(`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, {
      maxZoom: 19,
      maxNativeZoom: 16,
      attribution: `Tiles &copy; <a href="https://www.esri.com">Esri</a>, HERE, Garmin, ${OSM} · ${DATA}`,
    }),
    L.tileLayer(`${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, {
      maxZoom: 19,
      maxNativeZoom: 16,
      pane: 'overlayPane', // labels above the base, below the aircraft canvas
    }),
  ];
}

function fallbackLayer(): L.TileLayer {
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: `${OSM} · ${DATA}`,
  });
}

export type BasemapKind = 'dark' | 'satellite' | 'terrain';

const ESRI_ROOT = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const ESRI_CREDIT = `Tiles &copy; <a href="https://www.esri.com">Esri</a>`;

/** Satellite and terrain alternatives, each with its own labels on top. */
function altLayers(kind: Exclude<BasemapKind, 'dark'>): L.TileLayer[] {
  const base =
    kind === 'satellite'
      ? L.tileLayer(`${ESRI_ROOT}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, {
          maxZoom: 19,
          maxNativeZoom: 18, // sharp enough to see taxiway markings at most airports
          attribution: `${ESRI_CREDIT}, Maxar, Earthstar Geographics · ${DATA}`,
          className: 'basemap-satellite',
        })
      : L.tileLayer(`${ESRI_ROOT}/Elevation/World_Hillshade_Dark/MapServer/tile/{z}/{y}/{x}`, {
          maxZoom: 19,
          maxNativeZoom: 16,
          attribution: `${ESRI_CREDIT}, USGS, NGA, NASA, CGIAR · ${DATA}`,
        });
  const labels = L.tileLayer(
    kind === 'satellite'
      ? `${ESRI_ROOT}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`
      : `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`,
    { maxZoom: 19, maxNativeZoom: 16, pane: 'overlayPane' },
  );
  return [base, labels];
}

/** Adds the dark basemap; returns a function that switches to another basemap. */
export function addBasemap(map: L.Map): (kind: BasemapKind) => void {
  let current: L.TileLayer[] = addDark(map);
  let kind: BasemapKind = 'dark';
  return (next) => {
    if (next === kind) return;
    current.forEach((l) => l.remove());
    map.getContainer().classList.remove('basemap-inverted');
    current = next === 'dark' ? addDark(map) : altLayers(next);
    if (next !== 'dark') current.forEach((l) => l.addTo(map));
    kind = next;
  };
}

function addDark(map: L.Map): L.TileLayer[] {
  const layers = primaryLayers();
  layers.forEach((l) => l.addTo(map));
  map.attributionControl.setPrefix('SkyBrief by <a href="https://github.com/Yoenix13">YOENIX Labs</a> · <a href="https://leafletjs.com">Leaflet</a>');

  // Fall back only if the base layer never manages to load a single tile.
  const base = layers[0];
  let loaded = 0;
  let failed = 0;
  const onLoad = () => {
    loaded++;
    detach();
  };
  const onError = () => {
    if (++failed < 4 || loaded > 0) return;
    detach();
    layers.forEach((l) => l.remove());
    map.getContainer().classList.add('basemap-inverted');
    const fb = fallbackLayer().addTo(map);
    layers.splice(0, layers.length, fb);
  };
  const detach = () => base.off('tileload', onLoad).off('tileerror', onError);
  base.on('tileload', onLoad).on('tileerror', onError);
  return layers;
}
