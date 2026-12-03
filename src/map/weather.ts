import L from 'leaflet';

/**
 * Precipitation radar overlay from RainViewer (free, no key, allows browsers).
 * Shows the most recent radar frame and refreshes it every 10 minutes while enabled.
 * RainViewer's free tiles go up to zoom 7; Leaflet scales them up beyond that.
 */

const MAPS_URL = 'https://api.rainviewer.com/public/weather-maps.json';
const REFRESH_MS = 10 * 60_000;
const COLOR_SCHEME = 4; // "The Weather Channel" palette: reads well on a dark map
const ATTRIBUTION = 'Weather radar <a href="https://www.rainviewer.com">RainViewer</a>';

interface WeatherMaps {
  host: string;
  radar: { past: { time: number; path: string }[] };
}

export class WeatherRadar {
  private layer: L.TileLayer | null = null;
  private timer = 0;
  private alive = false;
  /** Unix seconds of the frame on screen, for the "radar as of" label. */
  frameTime: number | null = null;

  constructor(
    private map: L.Map,
    private onFrame: (unixSec: number | null) => void,
  ) {
    if (!map.getPane('weather')) {
      const pane = map.createPane('weather');
      pane.style.zIndex = '350'; // above the basemap, below labels (400) and aircraft (450)
      pane.style.pointerEvents = 'none';
    }
  }

  async enable() {
    if (this.alive) return;
    this.alive = true;
    await this.refresh();
    this.timer = window.setInterval(() => void this.refresh(), REFRESH_MS);
  }

  disable() {
    this.alive = false;
    window.clearInterval(this.timer);
    this.layer?.remove();
    this.layer = null;
    this.frameTime = null;
    this.onFrame(null);
  }

  private async refresh() {
    try {
      const res = await fetch(MAPS_URL);
      if (!res.ok || !this.alive) return;
      const maps = (await res.json()) as WeatherMaps;
      const frame = maps.radar.past.at(-1);
      if (!frame || !this.alive) return;

      const next = L.tileLayer(`${maps.host}${frame.path}/256/{z}/{x}/{y}/${COLOR_SCHEME}/1_1.png`, {
        pane: 'weather',
        opacity: 0.65,
        maxNativeZoom: 7,
        maxZoom: 19,
        attribution: ATTRIBUTION,
      });
      // Swap only once the new frame has loaded, so the radar never blinks out.
      next.once('load', () => {
        if (!this.alive) return next.remove();
        this.layer?.remove();
        this.layer = next;
      });
      next.addTo(this.map);
      this.frameTime = frame.time;
      this.onFrame(frame.time);
    } catch {
      // Keep the current frame; try again at the next refresh.
    }
  }
}
