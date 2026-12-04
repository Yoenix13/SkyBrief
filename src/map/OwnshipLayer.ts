import L from 'leaflet';

/**
 * The GPS own-ship symbol and its accuracy circle, as one element on top of the map canvases
 * (airport layout, airports, aircraft): Leaflet's marker pane sits below those canvases, so a
 * normal marker would be hidden under the taxiways.
 */
export class OwnshipLayer extends L.Layer {
  private el!: HTMLDivElement;
  private svg!: SVGSVGElement;
  private ring!: HTMLDivElement;
  private pos: L.LatLng | null = null;
  private accuracyM = 0;

  onAdd(map: L.Map) {
    this.el = L.DomUtil.create('div', 'ownship');
    this.el.innerHTML =
      '<div class="ownship__ring"></div>' +
      '<svg viewBox="-16 -16 32 32" width="32" height="32"><path class="ownship__arrow" d="M0 -13 L9 10 L0 5 L-9 10 Z"/><circle class="ownship__dot" r="6"/></svg>';
    this.ring = this.el.firstChild as HTMLDivElement;
    this.svg = this.el.querySelector('svg')!;
    map.getContainer().appendChild(this.el);
    this.update();
    return this;
  }

  onRemove() {
    this.el.remove();
    return this;
  }

  getEvents(): { [name: string]: L.LeafletEventHandlerFn } {
    return { move: this.update, zoom: this.update, viewreset: this.update, resize: this.update } as unknown as {
      [name: string]: L.LeafletEventHandlerFn;
    };
  }

  set(lat: number, lon: number, accuracyM: number, trackDeg: number | null) {
    this.pos = L.latLng(lat, lon);
    this.accuracyM = accuracyM;
    if (!this._map) return;
    this.el.classList.toggle('ownship--moving', trackDeg != null);
    this.svg.style.transform = `rotate(${trackDeg ?? 0}deg)`;
    this.update();
  }

  private update = () => {
    const map = this._map;
    if (!map || !this.pos) return;
    const p = map.latLngToContainerPoint(this.pos);
    this.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    // Accuracy circle: metres to pixels at this latitude and zoom.
    const mPerPx = (40_075_016.686 * Math.cos((this.pos.lat * Math.PI) / 180)) / (256 * 2 ** map.getZoom());
    const r = Math.min(2000, this.accuracyM / mPerPx);
    this.ring.style.width = this.ring.style.height = `${2 * r}px`;
    this.ring.style.display = r > 10 ? '' : 'none';
  };
}
