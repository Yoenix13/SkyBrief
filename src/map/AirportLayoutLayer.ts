import L from 'leaflet';
import { loadLayout, taxiName, type Layout, type LayoutKind } from '../data/airportLayout';
import { nearestAirports } from '../data/airports';

/**
 * The ground layout of airports, drawn when zoomed in close (zoom 13+), like an airport
 * diagram: aprons, terminals and hangars, taxiways at their real width with yellow centrelines
 * and black-and-yellow location signs, runways with their designators on red mandatory signs,
 * holding points, and gate / stand numbers. Data from OpenStreetMap (see api/layout.ts).
 *
 * Also answers "where on the airport is this point?" for the GPS own-ship (describe()).
 * Not for navigation: OpenStreetMap is edited by volunteers and may be incomplete or out of date.
 */

export const LAYOUT_FROM = 13;
const LABELS_FROM = 15;
const STANDS_FROM = 16;

const mercX = (lon: number) => (lon + 180) / 360;
const mercY = (lat: number) => {
  const s = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
const EARTH = 40_075_016.686;

const DEFAULT_WIDTH: Partial<Record<LayoutKind, number>> = { runway: 45, taxiway: 23, taxilane: 15, stopway: 45 };

const AREA_STYLE: Partial<Record<LayoutKind, { fill: string; stroke: string }>> = {
  apron: { fill: 'rgba(46,56,72,0.78)', stroke: 'rgba(120,138,165,0.55)' },
  terminal: { fill: 'rgba(76,99,138,0.92)', stroke: 'rgba(160,188,230,0.9)' },
  hangar: { fill: 'rgba(70,80,96,0.92)', stroke: 'rgba(150,162,182,0.8)' },
  helipad: { fill: 'rgba(60,70,86,0.9)', stroke: '#e8eef8' },
  runway: { fill: '#3b4250', stroke: '#e8eef8' },
  taxiway: { fill: 'rgba(58,66,80,0.95)', stroke: 'rgba(0,0,0,0)' },
};

/** A line or ring in normalised Mercator coordinates, with its bounding box. */
interface Geom {
  k: LayoutKind;
  label: string | null;
  /** Width in metres (lines). */
  w: number;
  xy: Float64Array;
  /** Rings: start offsets into xy (areas only). */
  rings?: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Prepared {
  ident: string;
  lines: Geom[];
  areas: Geom[];
  points: { k: LayoutKind; label: string | null; x: number; y: number }[];
  hasRunways: boolean;
}

function geom(k: LayoutKind, label: string | null, w: number, coords: number[][]): Geom {
  const total = coords.reduce((s, c) => s + c.length, 0);
  const xy = new Float64Array(total);
  const rings: number[] = [];
  let o = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of coords) {
    rings.push(o);
    for (let i = 0; i < c.length; i += 2) {
      const x = mercX(c[i + 1]);
      const y = mercY(c[i]);
      xy[o++] = x;
      xy[o++] = y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { k, label, w, xy, rings, minX, minY, maxX, maxY };
}

function prepare(ident: string, l: Layout): Prepared {
  const lines = l.lines.map((s) => geom(s.k, s.k === 'runway' ? (s.ref ?? null) : taxiName(s), s.w ?? DEFAULT_WIDTH[s.k] ?? 18, [s.c]));
  const areas = l.areas.map((a) => geom(a.k, a.k === 'runway' ? (a.ref ?? null) : (a.name ?? a.ref ?? null), 0, a.rings));
  // Big areas first, so terminals sit on top of aprons.
  const order: LayoutKind[] = ['apron', 'taxiway', 'runway', 'helipad', 'hangar', 'terminal'];
  areas.sort((a, b) => order.indexOf(a.k) - order.indexOf(b.k));
  return {
    ident,
    lines,
    areas,
    points: l.points.map((p) => ({ k: p.k, label: p.ref ?? p.name ?? null, x: mercX(p.lon), y: mercY(p.lat) })),
    hasRunways: l.lines.some((s) => s.k === 'runway') || l.areas.some((a) => a.k === 'runway'),
  };
}

/** Where a point is on the airport, for the GPS own-ship. */
export interface GroundPosition {
  airport: string;
  /** "Taxiway B", "Runway 17/35", "Stand 12", "Apron"… or null if off the mapped surfaces. */
  on: string | null;
  onRunway: boolean;
  /** A holding point or runway close ahead along the track. */
  ahead: string | null;
}

export class AirportLayoutLayer extends L.Layer {
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private frame = 0;
  private animatingZoom = false;
  private shown = new Map<string, Prepared>();
  private wanted = new Set<string>();
  /** Called when layouts arrive or go, so others (runway drawing, GPS) can refresh. */
  onChange: (() => void) | null = null;

  /** The OpenStreetMap credit, shown only while a layout is on screen. */
  private credited = false;
  private credit(on: boolean) {
    const ctl = this._map?.attributionControl;
    if (!ctl || on === this.credited) return;
    this.credited = on;
    const text = 'Airport layout © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · not for navigation';
    if (on) ctl.addAttribution(text);
    else ctl.removeAttribution(text);
  }

  /** True when a layout with its own runways covers part of the view (hide the simpler ones). */
  get detailed(): boolean {
    if (!this._map || this._map.getZoom() < LAYOUT_FROM) return false;
    for (const p of this.shown.values()) if (p.hasRunways) return true;
    return false;
  }

  onAdd(map: L.Map) {
    this.canvas = L.DomUtil.create('canvas', 'layout-canvas leaflet-zoom-animated');
    this.ctx = this.canvas.getContext('2d')!;
    map.getContainer().appendChild(this.canvas);
    this.resize();
    this.refresh();
    return this;
  }

  onRemove() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.credit(false);
    this.canvas.remove();
    return this;
  }

  getEvents(): { [name: string]: L.LeafletEventHandlerFn } {
    return {
      move: this.requestDraw,
      moveend: this.refresh,
      zoomanim: this.onZoomAnim,
      zoomend: this.onZoomEnd,
      resize: this.resize,
    } as unknown as { [name: string]: L.LeafletEventHandlerFn };
  }

  /** Loads the layout of the airports near the middle of the view when zoomed in close. */
  refresh = () => {
    const map = this._map;
    if (!map) return;
    if (map.getZoom() < LAYOUT_FROM) {
      if (this.shown.size) this.requestDraw();
      return;
    }
    const c = map.getCenter().wrap();
    const near = nearestAirports(c.lat, c.lng, 3, { maxType: 2 }).filter((n) => n.distNm < 4);
    for (const { airport: ap } of near) {
      if (this.wanted.has(ap.ident)) continue;
      this.wanted.add(ap.ident);
      loadLayout(ap.ident, ap.lat, ap.lon)
        .then((l) => {
          this.shown.set(ap.ident, prepare(ap.ident, l));
          this.requestDraw();
          this.onChange?.();
        })
        .catch(() => this.wanted.delete(ap.ident));
    }
    this.requestDraw();
  };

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
    this.onChange?.();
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
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const zoom = map.getZoom();
    this.credit(zoom >= LAYOUT_FROM && this.shown.size > 0);
    if (zoom < LAYOUT_FROM || !this.shown.size) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const size = map.getSize();
    const worldPx = 256 * 2 ** zoom;
    const tl = map.containerPointToLayerPoint([0, 0]).add(map.getPixelOrigin());
    // Wrap to the world copy in view.
    const shift = Math.floor(tl.x / worldPx) * worldPx;
    const ox = tl.x - shift;
    const oy = tl.y;
    const lat = map.getCenter().lat;
    const pxPerM = worldPx / (EARTH * Math.cos((lat * Math.PI) / 180));
    const fade = Math.min(1, (zoom - LAYOUT_FROM + 1) / 1.5);
    const vis = (g: Geom, padPx = 50) =>
      g.maxX * worldPx - ox > -padPx && g.minX * worldPx - ox < size.x + padPx && g.maxY * worldPx - oy > -padPx && g.minY * worldPx - oy < size.y + padPx;
    const path = (g: Geom, from = 0, to = g.xy.length) => {
      ctx.moveTo(g.xy[from] * worldPx - ox, g.xy[from + 1] * worldPx - oy);
      for (let i = from + 2; i < to; i += 2) ctx.lineTo(g.xy[i] * worldPx - ox, g.xy[i + 1] * worldPx - oy);
    };

    ctx.globalAlpha = fade;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const layouts = [...this.shown.values()];

    // 1. Areas: aprons, area-mapped taxiways and runways, hangars, terminals.
    for (const p of layouts)
      for (const g of p.areas) {
        const st = AREA_STYLE[g.k];
        if (!st || !vis(g)) continue;
        ctx.beginPath();
        const r = g.rings!;
        for (let k = 0; k < r.length; k++) {
          path(g, r[k], r[k + 1] ?? g.xy.length);
          ctx.closePath();
        }
        ctx.fillStyle = st.fill;
        ctx.fill('evenodd');
        ctx.lineWidth = g.k === 'runway' ? 1.5 : 1;
        ctx.strokeStyle = st.stroke;
        ctx.stroke();
      }

    // 2. Taxiway pavement (dark edge, then surface), then runways on top.
    const pavement = (kinds: LayoutKind[], color: string, edge: string) => {
      for (const p of layouts)
        for (const g of p.lines) {
          if (!kinds.includes(g.k) || !vis(g)) continue;
          const w = Math.max(2.5, g.w * pxPerM);
          ctx.beginPath();
          path(g);
          ctx.lineCap = g.k === 'runway' ? 'butt' : 'round';
          ctx.strokeStyle = edge;
          ctx.lineWidth = w + 2;
          ctx.stroke();
          ctx.strokeStyle = color;
          ctx.lineWidth = w;
          ctx.stroke();
        }
    };
    pavement(['taxiway', 'taxilane'], '#3a4250', 'rgba(8,11,18,0.85)');
    pavement(['stopway'], '#2c313b', 'rgba(8,11,18,0.85)');
    pavement(['runway'], '#3b4250', '#e8eef8');

    // 3. Markings: runway centreline dashes, taxiway yellow centrelines.
    for (const p of layouts)
      for (const g of p.lines) {
        if (!vis(g)) continue;
        if (g.k === 'runway' && zoom >= 14) {
          ctx.beginPath();
          path(g);
          ctx.lineCap = 'butt';
          ctx.strokeStyle = 'rgba(255,255,255,0.9)';
          ctx.lineWidth = Math.max(1, 0.9 * pxPerM);
          ctx.setLineDash([Math.max(6, 30 * pxPerM), Math.max(5, 20 * pxPerM)]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if ((g.k === 'taxiway' || g.k === 'taxilane') && zoom >= 14) {
          ctx.beginPath();
          path(g);
          ctx.lineCap = 'round';
          ctx.strokeStyle = g.k === 'taxilane' ? 'rgba(255,210,63,0.6)' : '#ffd23f';
          ctx.lineWidth = Math.max(1, Math.min(2.5, 0.4 * pxPerM));
          ctx.stroke();
        }
      }

    // 4. Holding points: mapped as short lines across the taxiway, or as single nodes.
    for (const p of layouts) {
      for (const g of p.lines) {
        if (g.k !== 'holding_position' || !vis(g)) continue;
        ctx.beginPath();
        path(g);
        ctx.lineCap = 'butt';
        ctx.strokeStyle = '#ff3b3b';
        ctx.lineWidth = Math.max(2.5, 1.2 * pxPerM);
        ctx.stroke();
        ctx.strokeStyle = '#ffd23f';
        ctx.lineWidth = Math.max(1, 0.4 * pxPerM);
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (zoom >= 14)
        for (const pt of p.points) {
          if (pt.k !== 'holding_position') continue;
          const x = pt.x * worldPx - ox;
          const y = pt.y * worldPx - oy;
          if (x < -20 || y < -20 || x > size.x + 20 || y > size.y + 20) continue;
          ctx.beginPath();
          ctx.arc(x, y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ff3b3b';
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.fillRect(x - 3, y - 0.9, 6, 1.8);
        }
    }

    // 5. Gates, stands and windsocks.
    if (zoom >= STANDS_FROM) {
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const p of layouts)
        for (const pt of p.points) {
          if (pt.k !== 'gate' && pt.k !== 'parking_position' && pt.k !== 'windsock' && pt.k !== 'helipad') continue;
          const x = pt.x * worldPx - ox;
          const y = pt.y * worldPx - oy;
          if (x < -30 || y < -30 || x > size.x + 30 || y > size.y + 30) continue;
          if (pt.k === 'windsock') {
            ctx.beginPath();
            ctx.moveTo(x - 2, y + 5);
            ctx.lineTo(x - 2, y - 6);
            ctx.lineTo(x + 7, y - 4);
            ctx.lineTo(x - 2, y - 1);
            ctx.fillStyle = '#ff8a3d';
            ctx.strokeStyle = '#05080f';
            ctx.lineWidth = 1;
            ctx.fill();
            ctx.stroke();
            continue;
          }
          const gate = pt.k === 'gate';
          ctx.beginPath();
          ctx.arc(x, y, gate ? 3 : 2.2, 0, Math.PI * 2);
          ctx.fillStyle = gate ? '#4cc3ff' : '#e8eef8';
          ctx.fill();
          if (!pt.label) continue;
          const t = pt.label;
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(5,8,15,0.95)';
          ctx.strokeText(t, x, y - 9);
          ctx.fillStyle = gate ? '#9fdcff' : '#e8eef8';
          ctx.fillText(t, x, y - 9);
        }
    }

    // 6. Signs: taxiway names (yellow on black, as on location signs), runway designators
    //    (white on red, as on mandatory signs), terminal names. Placed where they don't overlap.
    if (zoom >= LABELS_FROM - 1) this.drawSigns(layouts, worldPx, ox, oy, size, zoom);
    ctx.globalAlpha = 1;
  }

  private drawSigns(layouts: Prepared[], worldPx: number, ox: number, oy: number, size: L.Point, zoom: number) {
    const ctx = this.ctx;
    ctx.font = '700 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const taken: [number, number, number, number][] = [];
    const place = (x: number, y: number, w: number, h: number) => {
      if (x < 0 || y < 0 || x > size.x || y > size.y) return false;
      for (const [bx, by, bw, bh] of taken) if (Math.abs(x - bx) < (w + bw) / 2 + 3 && Math.abs(y - by) < (h + bh) / 2 + 3) return false;
      taken.push([x, y, w, h]);
      return true;
    };
    const sign = (x: number, y: number, text: string, bg: string, fg: string, border: string) => {
      const w = ctx.measureText(text).width + 8;
      const h = 15;
      if (!place(x, y, w, h)) return;
      ctx.fillStyle = bg;
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.strokeRect(x - w / 2 + 0.5, y - h / 2 + 0.5, w - 1, h - 1);
      ctx.fillStyle = fg;
      ctx.fillText(text, x, y + 0.5);
    };

    // Runway designators at both ends of each runway.
    for (const p of layouts)
      for (const g of p.lines) {
        if (g.k !== 'runway' || !g.label) continue;
        const ends = g.label.split('/').map((s) => s.trim());
        const n = g.xy.length;
        const pts: [number, number][] = [
          [g.xy[0] * worldPx - ox, g.xy[1] * worldPx - oy],
          [g.xy[n - 2] * worldPx - ox, g.xy[n - 1] * worldPx - oy],
        ];
        // Which end is which: the designator ×10 is roughly the heading from that end.
        const hdg = (Math.atan2(pts[1][0] - pts[0][0], -(pts[1][1] - pts[0][1])) * 180) / Math.PI;
        const first = parseInt(ends[0], 10);
        const swap = ends.length === 2 && Number.isFinite(first) && Math.abs(((((first * 10 - hdg) % 360) + 540) % 360) - 180) > 90;
        const [a, b] = swap ? [ends[1], ends[0]] : [ends[0], ends[1] ?? ''];
        // Inset the label from the very end so it sits on the runway.
        const dx = pts[1][0] - pts[0][0];
        const dy = pts[1][1] - pts[0][1];
        const len = Math.hypot(dx, dy) || 1;
        const ins = Math.min(40, len / 4);
        if (a) sign(pts[0][0] + (dx / len) * ins, pts[0][1] + (dy / len) * ins, a, '#d0021b', '#ffffff', '#ffffff');
        if (b) sign(pts[1][0] - (dx / len) * ins, pts[1][1] - (dy / len) * ins, b, '#d0021b', '#ffffff', '#ffffff');
      }

    if (zoom < LABELS_FROM) return;

    // Taxiway names: one sign per ~260 px of each taxiway.
    const STEP = 260;
    for (const p of layouts)
      for (const g of p.lines) {
        if ((g.k !== 'taxiway' && g.k !== 'taxilane') || !g.label) continue;
        if (g.k === 'taxilane' && zoom < 16) continue;
        // Short connectors (A1, B2…) get one sign in their middle.
        let total = 0;
        for (let i = 2; i < g.xy.length; i += 2) total += Math.hypot(g.xy[i] - g.xy[i - 2], g.xy[i + 1] - g.xy[i - 1]) * worldPx;
        if (total < 24) continue;
        let run = Math.min(STEP / 2, total / 2);
        for (let i = 2; i < g.xy.length; i += 2) {
          const x0 = g.xy[i - 2] * worldPx - ox;
          const y0 = g.xy[i - 1] * worldPx - oy;
          const x1 = g.xy[i] * worldPx - ox;
          const y1 = g.xy[i + 1] * worldPx - oy;
          const seg = Math.hypot(x1 - x0, y1 - y0);
          while (run <= seg) {
            const f = run / seg;
            sign(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, g.label, '#0b0b0b', '#ffd23f', '#ffd23f');
            run += STEP;
          }
          run -= seg;
        }
      }

    // Terminal and hangar names.
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    for (const p of layouts)
      for (const g of p.areas) {
        if ((g.k !== 'terminal' && g.k !== 'hangar') || !g.label) continue;
        const x = ((g.minX + g.maxX) / 2) * worldPx - ox;
        const y = ((g.minY + g.maxY) / 2) * worldPx - oy;
        const w = ctx.measureText(g.label).width;
        if ((g.maxX - g.minX) * worldPx < w * 0.6 || !place(x, y, w, 13)) continue;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(5,8,15,0.9)';
        ctx.strokeText(g.label, x, y);
        ctx.fillStyle = g.k === 'terminal' ? '#ffffff' : '#c9d3e3';
        ctx.fillText(g.label, x, y);
      }
  }

  /**
   * What part of the airport a position is on, and what is close ahead along the track:
   * used by the GPS own-ship card.
   */
  describe(lat: number, lon: number, trackDeg: number | null): GroundPosition | null {
    const x = mercX(lon);
    const y = mercY(lat);
    const mPerUnit = EARTH * Math.cos((lat * Math.PI) / 180);
    for (const p of this.shown.values()) {
      const all = [...p.lines, ...p.areas];
      if (!all.length) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const g of all) {
        minX = Math.min(minX, g.minX);
        maxX = Math.max(maxX, g.maxX);
        minY = Math.min(minY, g.minY);
        maxY = Math.max(maxY, g.maxY);
      }
      const marg = 300 / mPerUnit;
      if (x < minX - marg || x > maxX + marg || y < minY - marg || y > maxY + marg) continue;

      // On a line-mapped surface? Distance to its centreline within half its width.
      const onLine = (kinds: LayoutKind[], px: number, py: number) => {
        let best: Geom | null = null;
        let bestD = Infinity;
        for (const g of p.lines) {
          if (!kinds.includes(g.k)) continue;
          const d = distToLine(g, px, py) * mPerUnit;
          if (d <= g.w / 2 + 4 && d < bestD) (best = g), (bestD = d);
        }
        return best;
      };
      const inArea = (kinds: LayoutKind[], px: number, py: number) =>
        p.areas.find((g) => kinds.includes(g.k) && px >= g.minX && px <= g.maxX && py >= g.minY && py <= g.maxY && inside(g, px, py)) ?? null;

      const rwy = onLine(['runway'], x, y) ?? inArea(['runway'], x, y);
      let on: string | null = null;
      if (rwy) on = `Runway ${rwy.label ?? ''}`.trim();
      else {
        const twy = onLine(['taxiway', 'taxilane'], x, y);
        if (twy) on = twy.label ? `${twy.k === 'taxilane' ? 'Taxilane' : 'Taxiway'} ${twy.label}` : twy.k === 'taxilane' ? 'Taxilane' : 'Taxiway';
        else {
          // A stand within 25 m, else the apron or a building.
          let stand: string | null = null;
          let sd = 25;
          for (const pt of p.points) {
            if (pt.k !== 'parking_position' && pt.k !== 'gate') continue;
            const d = Math.hypot(pt.x - x, pt.y - y) * mPerUnit;
            if (d < sd && pt.label) (sd = d), (stand = `${pt.k === 'gate' ? 'Gate' : 'Stand'} ${pt.label}`);
          }
          const area = inArea(['apron', 'taxiway', 'terminal', 'hangar', 'helipad'], x, y);
          on = stand ?? (area ? (area.k === 'apron' ? 'Apron' : area.k === 'taxiway' ? 'Taxiway' : (area.label ?? area.k)) : null);
        }
      }

      // Look ahead 60 m along the track: a holding point or a runway edge.
      let ahead: string | null = null;
      if (trackDeg != null && !rwy) {
        const t = (trackDeg * Math.PI) / 180;
        for (const dist of [15, 30, 45, 60]) {
          const ax = x + (Math.sin(t) * dist) / mPerUnit;
          const ay = y - (Math.cos(t) * dist) / mPerUnit;
          const hold =
            p.lines.some((g) => g.k === 'holding_position' && distToLine(g, ax, ay) * mPerUnit < 8) ||
            p.points.some((pt) => pt.k === 'holding_position' && Math.hypot(pt.x - ax, pt.y - ay) * mPerUnit < 10);
          if (hold) {
            ahead = `Holding point ${dist} m ahead`;
            break;
          }
          const r = onLine(['runway'], ax, ay) ?? inArea(['runway'], ax, ay);
          if (r) {
            ahead = `Runway ${r.label ?? ''} ${dist} m ahead`.replace('  ', ' ');
            break;
          }
        }
      }
      return { airport: p.ident, on, onRunway: !!rwy, ahead };
    }
    return null;
  }
}

/** Distance from a point to a polyline, in the same (Mercator) units. */
function distToLine(g: Geom, px: number, py: number): number {
  let best = Infinity;
  for (let i = 2; i < g.xy.length; i += 2) {
    const x0 = g.xy[i - 2];
    const y0 = g.xy[i - 1];
    const dx = g.xy[i] - x0;
    const dy = g.xy[i + 1] - y0;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy)));
  }
  return best;
}

/** Point in polygon (even-odd over all rings, so holes work). */
function inside(g: Geom, px: number, py: number): boolean {
  let c = false;
  const r = g.rings!;
  for (let k = 0; k < r.length; k++) {
    const from = r[k];
    const to = r[k + 1] ?? g.xy.length;
    for (let i = from, j = to - 2; i < to; j = i, i += 2) {
      const xi = g.xy[i];
      const yi = g.xy[i + 1];
      const xj = g.xy[j];
      const yj = g.xy[j + 1];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}
