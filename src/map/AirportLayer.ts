import L from 'leaflet';
import type { Airport, RunwayGeometry } from '../data/airports';

/**
 * Every airport in the world on one canvas, below the aircraft.
 *
 * Positions are kept as normalised Web Mercator coordinates (0–1), so a redraw is a multiply
 * per airport: ~50,000 airports pan smoothly. Which airports show depends on the zoom:
 *   large   from the start        labels from zoom 5
 *   medium  from zoom 6           labels from zoom 8
 *   small   from zoom 8 (loaded on demand)   labels from zoom 10
 * Labels skip any spot already taken, so they never pile up.
 */

const SHOW_FROM = [3, 6, 8, 8]; // by airport type: large, medium, small, seaplane
const LABEL_FROM = [5, 8, 10, 10];
const HIT_RADIUS = 9;
const RUNWAYS_FROM = 10;
const RUNWAY_LABELS_FROM = 12;
const RUNWAY_COLOR = ['#aab6c8', '#7d9a62', '#4f8fd6']; // paved, unpaved (grass, dirt…), water

const mercX = (lon: number) => (lon + 180) / 360;
const mercY = (lat: number) => {
  const s = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};

const STYLE = [
  { r: 4.5, stroke: '#e8eefc', fill: '#0b1220', width: 1.6 }, // large
  { r: 3.4, stroke: '#a9b8cf', fill: '#0b1220', width: 1.3 }, // medium
  { r: 2.2, stroke: '#6f7f97', fill: '#6f7f97', width: 1 }, // small
  { r: 2.2, stroke: '#4c8dcf', fill: '#4c8dcf', width: 1 }, // seaplane
];

export class AirportLayer extends L.Layer {
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private list: Airport[] = [];
  private mx = new Float64Array(0);
  private my = new Float64Array(0);
  private selected: string | null = null;
  private frame = 0;
  private animatingZoom = false;
  private hoverIdx = -1;
  /** True when a detailed airport layout is drawn instead (see AirportLayoutLayer). */
  hideRunways: () => boolean = () => false;
  // Runways: normalised Mercator end points, width, kind, designators.
  private rw: Float64Array = new Float64Array(0);
  private rwInfo: number[] = [];
  private rwIds: string[] = [];

  private hitX = new Float32Array(0);
  private hitY = new Float32Array(0);
  private hitIdx = new Int32Array(0);
  private hitCount = 0;

  /** Major airports first, then small ones once loaded; order = draw order (big on top). */
  setAirports(list: Airport[]) {
    // Draw small first so big airports end up on top.
    this.list = [...list].sort((a, b) => b.type - a.type);
    const n = this.list.length;
    this.mx = new Float64Array(n);
    this.my = new Float64Array(n);
    this.hitX = new Float32Array(n);
    this.hitY = new Float32Array(n);
    this.hitIdx = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const a = this.list[i];
      const lat = Math.max(-85.05, Math.min(85.05, a.lat));
      const s = Math.sin((lat * Math.PI) / 180);
      this.mx[i] = (a.lon + 180) / 360;
      this.my[i] = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    }
    this.requestDraw();
  }

  setRunways(g: RunwayGeometry) {
    const n = g.id.length;
    this.rw = new Float64Array(n * 4);
    this.rwInfo = new Array(n * 2);
    for (let i = 0; i < n; i++) {
      const o = i * 6;
      this.rw[i * 4] = mercX(g.r[o + 1]);
      this.rw[i * 4 + 1] = mercY(g.r[o]);
      this.rw[i * 4 + 2] = mercX(g.r[o + 3]);
      this.rw[i * 4 + 3] = mercY(g.r[o + 2]);
      this.rwInfo[i * 2] = g.r[o + 4];
      this.rwInfo[i * 2 + 1] = g.r[o + 5];
    }
    this.rwIds = g.id;
    this.requestDraw();
  }

  redraw() {
    this.requestDraw();
  }

  setSelected(ident: string | null) {
    this.selected = ident;
    this.requestDraw();
  }

  /** The airport under a container point, if any. */
  hitTest(p: L.Point): Airport | null {
    let best = -1;
    let bestD = HIT_RADIUS * HIT_RADIUS;
    for (let k = 0; k < this.hitCount; k++) {
      const dx = this.hitX[k] - p.x;
      const dy = this.hitY[k] - p.y;
      const d = dx * dx + dy * dy;
      // Prefer bigger airports when two are within reach.
      if (d <= bestD || (best >= 0 && d <= HIT_RADIUS * HIT_RADIUS && this.list[this.hitIdx[k]].type < this.list[best].type)) {
        bestD = d;
        best = this.hitIdx[k];
      }
    }
    return best >= 0 ? this.list[best] : null;
  }

  setHover(a: Airport | null) {
    const idx = a ? this.list.indexOf(a) : -1;
    if (idx === this.hoverIdx) return;
    this.hoverIdx = idx;
    this.requestDraw();
  }

  onAdd(map: L.Map) {
    this.canvas = L.DomUtil.create('canvas', 'airport-canvas leaflet-zoom-animated');
    this.ctx = this.canvas.getContext('2d')!;
    map.getContainer().appendChild(this.canvas);
    this.resize();
    return this;
  }

  onRemove() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.canvas.remove();
    this.hitCount = 0;
    return this;
  }

  getEvents(): { [name: string]: L.LeafletEventHandlerFn } {
    return {
      move: this.requestDraw,
      zoomanim: this.onZoomAnim,
      zoomend: this.onZoomEnd,
      resize: this.resize,
    } as unknown as { [name: string]: L.LeafletEventHandlerFn };
  }

  private onZoomAnim = (e: L.ZoomAnimEvent) => {
    const map = this._map;
    this.animatingZoom = true;
    const scale = map.getZoomScale(e.zoom, map.getZoom());
    const offset = map
      .project(map.containerPointToLatLng([0, 0]), e.zoom)
      .subtract(map.project(e.center, e.zoom))
      .add(map.getSize().divideBy(2));
    L.DomUtil.setTransform(this.canvas, offset, scale);
  };

  private onZoomEnd = () => {
    this.animatingZoom = false;
    L.DomUtil.setTransform(this.canvas, L.point(0, 0), 1);
    this.requestDraw();
  };

  private resize = () => {
    const size = this._map.getSize();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(size.x * dpr);
    this.canvas.height = Math.round(size.y * dpr);
    this.canvas.style.width = `${size.x}px`;
    this.canvas.style.height = `${size.y}px`;
    this.requestDraw();
  };

  private requestDraw = () => {
    if (this.frame || !this._map) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.animatingZoom) this.draw();
    });
  };

  private draw() {
    const map = this._map;
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const zoom = map.getZoom();
    const size = map.getSize();
    const worldPx = 256 * 2 ** zoom;
    const tl = map.containerPointToLayerPoint([0, 0]).add(map.getPixelOrigin());
    const pad = 40;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (zoom >= RUNWAYS_FROM && this.rwIds.length && !this.hideRunways()) this.drawRunways(tl, worldPx, size, zoom);

    // Dots, smallest airports first.
    let n = 0;
    let selK = -1;
    const shrink = 1;
    for (let i = 0; i < this.list.length; i++) {
      const a = this.list[i];
      if (zoom < SHOW_FROM[a.type] && a.ident !== this.selected) continue;
      let x = this.mx[i] * worldPx - tl.x;
      x = ((((x + pad) % worldPx) + worldPx) % worldPx) - pad;
      const y = this.my[i] * worldPx - tl.y;
      if (x > size.x + pad || y < -pad || y > size.y + pad) continue;
      this.hitX[n] = x;
      this.hitY[n] = y;
      this.hitIdx[n] = i;
      if (a.ident === this.selected) selK = n;
      n++;
      const st = STYLE[a.type];
      if (zoom >= 13 && a.ident !== this.selected && a.ident !== this.list[this.hoverIdx]?.ident) {
        // Close in, runways tell the story: a small marker only.
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = st.stroke;
        ctx.fill();
        continue;
      }
      if (zoom < 5 && a.ident !== this.selected) {
        // World view: just a faint dot per major airport, so the map stays readable.
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = '#cfd8e6';
        ctx.fillRect(x - 1.25, y - 1.25, 2.5, 2.5);
        ctx.globalAlpha = 1;
        continue;
      }
      ctx.beginPath();
      ctx.arc(x, y, st.r * shrink, 0, Math.PI * 2);
      ctx.fillStyle = st.fill;
      ctx.fill();
      ctx.lineWidth = st.width;
      ctx.strokeStyle = st.stroke;
      ctx.stroke();
      if (a.type === 0 && zoom >= 5) {
        ctx.beginPath();
        ctx.arc(x, y, 1.4, 0, Math.PI * 2);
        ctx.fillStyle = st.stroke;
        ctx.fill();
      }
    }
    this.hitCount = n;

    // Labels, biggest airports first, skipping spots already taken.
    ctx.font = '600 10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    const taken: number[][] = [];
    const free = (x: number, y: number, w: number) =>
      !taken.some(([bx, by, bw]) => x < bx + bw + 4 && x + w + 4 > bx && Math.abs(y - by) < 13);
    const label = (k: number, strong: boolean) => {
      const a = this.list[this.hitIdx[k]];
      const text = a.type <= 1 && a.iata ? a.iata : a.icao;
      // Fields without a real code get placeholder ids like "GB-0756": label those only on hover.
      if (!strong && text.includes('-')) return;
      const x = this.hitX[k] + 7;
      const y = this.hitY[k];
      const w = ctx.measureText(text).width;
      if (!strong && !free(x, y, w)) return;
      taken.push([x, y, w]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(5,8,15,0.9)';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = strong ? '#ffffff' : a.type === 0 ? '#dbe4f3' : '#9aa9bf';
      ctx.fillText(text, x, y);
    };
    for (let k = n - 1; k >= 0; k--) {
      const a = this.list[this.hitIdx[k]];
      if (k !== selK && zoom >= LABEL_FROM[a.type]) label(k, false);
    }

    // Hovered and selected airports: always labelled, with a ring.
    for (const [idx, ring] of [
      [this.hoverIdx, 'rgba(255,255,255,0.5)'],
      [selK >= 0 ? this.hitIdx[selK] : -1, '#36e3c4'],
    ] as const) {
      if (idx < 0) continue;
      let k = -1;
      for (let j = 0; j < n; j++) if (this.hitIdx[j] === idx) k = j;
      if (k < 0) continue;
      ctx.beginPath();
      ctx.arc(this.hitX[k], this.hitY[k], 9, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = ring;
      ctx.stroke();
      label(k, true);
    }
  }

  /** Runways at their real width (at least 2 px), with designators and centrelines close in. */
  private drawRunways(tl: L.Point, worldPx: number, size: L.Point, zoom: number) {
    const ctx = this.ctx;
    const n = this.rwIds.length;
    const pad = 200;
    const labels: [number, number, string][] = [];
    ctx.lineCap = 'butt';
    for (let i = 0; i < n; i++) {
      let x1 = this.rw[i * 4] * worldPx - tl.x;
      const y1 = this.rw[i * 4 + 1] * worldPx - tl.y;
      let x2 = this.rw[i * 4 + 2] * worldPx - tl.x;
      const y2 = this.rw[i * 4 + 3] * worldPx - tl.y;
      // Bring onto the world copy in view.
      const shift = Math.floor((x1 + pad) / worldPx) * worldPx;
      x1 -= shift;
      x2 -= shift;
      if (Math.max(x1, x2) < -pad || Math.min(x1, x2) > size.x + pad || Math.max(y1, y2) < -pad || Math.min(y1, y2) > size.y + pad) continue;
      const kind = this.rwInfo[i * 2 + 1];
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * this.rw[i * 4 + 1]))) ; // radians
      const mPerPx = (40_075_016.686 * Math.cos(lat)) / worldPx;
      const widthFt = this.rwInfo[i * 2] || 75;
      const w = Math.min(80, Math.max(2, (widthFt * 0.3048) / mPerPx));
      ctx.globalAlpha = kind & 4 ? 0.5 : 1;
      ctx.strokeStyle = 'rgba(3,6,12,0.75)';
      ctx.lineWidth = w + 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.strokeStyle = RUNWAY_COLOR[kind & 3] ?? RUNWAY_COLOR[0];
      ctx.lineWidth = w;
      ctx.stroke();
      if (zoom >= 13 && w >= 6 && (kind & 3) === 0) {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = Math.max(1, w / 30);
        ctx.setLineDash([Math.max(6, w * 0.6), Math.max(5, w * 0.45)]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = 1;
      if (zoom >= RUNWAY_LABELS_FROM) {
        const [a, b] = this.rwIds[i].split('/');
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const ux = (x2 - x1) / len;
        const uy = (y2 - y1) / len;
        // Each designator sits just beyond its own threshold.
        if (a) labels.push([x1 - ux * 12, y1 - uy * 12, a]);
        if (b) labels.push([x2 + ux * 12, y2 + uy * 12, b]);
      }
    }
    if (labels.length) {
      ctx.font = '700 10px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const [x, y, t] of labels) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(5,8,15,0.9)';
        ctx.strokeText(t, x, y);
        ctx.fillStyle = '#f3f6fb';
        ctx.fillText(t, x, y);
      }
      ctx.textAlign = 'start';
    }
  }
}
