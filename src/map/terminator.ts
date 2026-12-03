import L from 'leaflet';

/**
 * Day / night overlay: shades the part of the world where the sun is down, updated every
 * minute. Sun position from the standard low-precision solar formulas (good to ~0.1°).
 */

const RAD = Math.PI / 180;

/** Subsolar point (where the sun is overhead) at a given time. */
export function subsolarPoint(ms: number): { lat: number; lon: number } {
  const d = ms / 86_400_000 - 10_957.5; // days since J2000.0
  const g = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / RAD;
  const decl = Math.asin(Math.sin(e) * Math.sin(L)) / RAD;
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  let lon = ra - gmst * 15;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return { lat: decl, lon };
}

/** Polygon of the night side, repeated over three world copies so panning never shows a seam. */
function nightPolygon(ms: number): L.LatLngTuple[] {
  const sun = subsolarPoint(ms);
  const tanDecl = Math.tan((Math.abs(sun.lat) < 0.01 ? 0.01 : sun.lat) * RAD);
  const pts: L.LatLngTuple[] = [];
  for (let lon = -540; lon <= 540; lon += 2) {
    const lat = Math.atan(-Math.cos((lon - sun.lon) * RAD) / tanDecl) / RAD;
    pts.push([lat, lon]);
  }
  // Close over the pole that is in darkness.
  const pole = sun.lat > 0 ? -90 : 90;
  pts.push([pole, 540], [pole, -540]);
  return pts;
}

export class DayNight {
  private layer: L.Polygon | null = null;
  private timer = 0;

  constructor(private map: L.Map) {
    if (!map.getPane('daynight')) {
      const pane = map.createPane('daynight');
      pane.style.zIndex = '340'; // above the basemap, below weather radar and labels
      pane.style.pointerEvents = 'none';
    }
  }

  enable() {
    if (this.layer) return;
    this.layer = L.polygon(nightPolygon(Date.now()), {
      pane: 'daynight',
      interactive: false,
      stroke: false,
      fillColor: '#000814',
      fillOpacity: 0.38,
      renderer: L.svg({ pane: 'daynight' }),
    }).addTo(this.map);
    this.timer = window.setInterval(() => this.layer?.setLatLngs(nightPolygon(Date.now())), 60_000);
  }

  disable() {
    window.clearInterval(this.timer);
    this.layer?.remove();
    this.layer = null;
  }
}
