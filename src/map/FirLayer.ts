import L from 'leaflet';
import { firLabel, loadFirs, type Fir } from '../data/firs';

/**
 * FIR boundaries: thin outlines with the FIR code and name at its label point, and the FIR of
 * the current selection highlighted. Drawn by Leaflet's canvas renderer in its own pane,
 * above the weather and below the map labels.
 */

const LABELS_FROM = 4;
const ATTRIBUTION = 'FIRs <a href="https://github.com/vatsimnetwork/vatspy-data-project">VATSpy Data Project</a> (CC BY-SA 4.0)';
const STYLE: L.PathOptions = { color: '#9a8cff', weight: 1, opacity: 0.55, fill: false, interactive: false };
const OCEANIC: L.PathOptions = { ...STYLE, color: '#5fb4ff', dashArray: '6 5' };
const HIGHLIGHT: L.PathOptions = { color: '#c3b8ff', weight: 2, opacity: 0.95, fillColor: '#9a8cff', fillOpacity: 0.08, interactive: false };

export class FirLayer {
  private group: L.LayerGroup;
  private labels: L.LayerGroup;
  private highlight: L.LayerGroup;
  private renderer: L.Canvas;
  private firs: Fir[] = [];
  private on = false;
  private highlightId: string | null = null;

  constructor(private map: L.Map) {
    if (!map.getPane('firs')) {
      const pane = map.createPane('firs');
      pane.style.zIndex = '360';
      pane.style.pointerEvents = 'none';
    }
    this.renderer = L.canvas({ pane: 'firs', padding: 0.3 });
    this.group = L.layerGroup();
    this.labels = L.layerGroup();
    this.highlight = L.layerGroup();
    map.on('zoomend', this.updateLabels);
  }

  async enable() {
    if (this.on) return;
    this.on = true;
    if (!this.firs.length) {
      try {
        this.firs = await loadFirs();
      } catch {
        return;
      }
      this.build();
    }
    if (!this.on) return;
    this.map.attributionControl?.addAttribution(ATTRIBUTION);
    this.group.addTo(this.map);
    this.highlight.addTo(this.map);
    this.updateLabels();
  }

  disable() {
    if (this.on) this.map.attributionControl?.removeAttribution(ATTRIBUTION);
    this.on = false;
    this.group.remove();
    this.labels.remove();
    this.highlight.remove();
  }

  destroy() {
    this.disable();
    this.map.off('zoomend', this.updateLabels);
  }

  /** Highlight one FIR (the one the selected aircraft or place is in). */
  setHighlight(fir: Fir | null) {
    if ((fir?.id ?? null) === this.highlightId) return;
    this.highlightId = fir?.id ?? null;
    this.highlight.clearLayers();
    if (fir) this.highlight.addLayer(L.polygon(this.latLngs(fir), { ...HIGHLIGHT, renderer: this.renderer }));
  }

  private latLngs(f: Fir): L.LatLngTuple[][] {
    return f.rings.map((r) => {
      const out: L.LatLngTuple[] = [];
      for (let i = 0; i < r.length; i += 2) out.push([r[i], r[i + 1]]);
      return out;
    });
  }

  private build() {
    for (const f of this.firs) {
      this.group.addLayer(L.polygon(this.latLngs(f), { ...(f.oceanic ? OCEANIC : STYLE), renderer: this.renderer }));
      this.labels.addLayer(
        L.marker(f.label, {
          interactive: false,
          keyboard: false,
          pane: 'firs',
          icon: L.divIcon({
            className: `fir-label${f.oceanic ? ' fir-label--oceanic' : ''}`,
            html: `<b>${f.id}</b><span>${firLabel(f).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`,
            iconSize: [0, 0],
          }),
        }),
      );
    }
  }

  private updateLabels = () => {
    if (!this.on) return;
    if (this.map.getZoom() >= LABELS_FROM) this.labels.addTo(this.map);
    else this.labels.remove();
  };
}
