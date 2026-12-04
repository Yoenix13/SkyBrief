import L from 'leaflet';
import type { Aircraft } from '../types';
import { altitudeColor } from '../lib/units';
import { SHAPE_SCALE, shapeFor, sprite } from './shapes';
import { getTrail } from './trails';
import { getTrailColorMode, onTrailColorMode, segmentColor } from './trailColors';

/**
 * Renders every aircraft onto ONE <canvas> overlay.
 *
 * Thousands of DOM markers (L.Marker + rotated divIcon) make panning crawl; a canvas
 * redraw of pre-rendered sprites takes ~1–3 ms for 10k aircraft. The canvas is fixed to
 * the map container and redrawn on each `move` (throttled to one per animation frame).
 * Clicks are hit-tested against the screen positions from the last draw.
 */

const HIT_RADIUS = 14;
const PREDICT_SECONDS = 180; // selected aircraft's speed vector: where it'll be in 3 min
const LABEL_MIN_ZOOM = 9;
const LABEL_MAX_COUNT = 350;

function iconSize(zoom: number) {
  if (zoom < 5) return 14;
  if (zoom < 8) return 18;
  return 24;
}

/** Great-circle destination point — used to draw the projected track of the selection. */
function destination(lat: number, lon: number, bearingDeg: number, distM: number): L.LatLng {
  const R = 6_371_000;
  const δ = distM / R;
  const θ = (bearingDeg * Math.PI) / 180;
  const φ1 = (lat * Math.PI) / 180;
  const λ1 = (lon * Math.PI) / 180;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 =
    λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return L.latLng((φ2 * 180) / Math.PI, (λ2 * 180) / Math.PI);
}

export class AircraftLayer extends L.Layer {
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private aircraft: Aircraft[] = [];
  private selectedId: string | null = null;
  private hoveredIdx = -1;
  private frame = 0;
  private animatingZoom = false;

  // Projected (world-pixel) coordinates, cached per zoom level.
  private projZoom = -1;
  private projX = new Float64Array(0);
  private projY = new Float64Array(0);
  // Velocity in world pixels per second at projZoom, for smooth "live" motion.
  private velX = new Float32Array(0);
  private velY = new Float32Array(0);
  private liveMotion = false;
  private labels = true;
  private allTrails = false;
  private motionTimer = 0;

  // Screen positions from the last draw, for hit-testing.
  private hitX = new Float32Array(0);
  private hitY = new Float32Array(0);
  private hitIdx = new Int32Array(0);
  private hitCount = 0;

  /** Id of the aircraft under a container point, if any (the map decides what a click does). */
  pick(p: L.Point): string | null {
    const idx = this.hitTest(p);
    return idx >= 0 ? this.aircraft[idx].icao24 : null;
  }

  get hovering(): boolean {
    return this.hoveredIdx >= 0;
  }

  setAircraft(list: Aircraft[]) {
    this.aircraft = list;
    this.projZoom = -1;
    this.hoveredIdx = -1;
    this.requestDraw();
  }

  setSelected(id: string | null) {
    this.selectedId = id;
    this.requestDraw();
  }

  /** Trails behind every aircraft on screen (the selected one always has its trail). */
  setTrails(on: boolean) {
    this.allTrails = on;
    this.requestDraw();
  }

  setLabels(on: boolean) {
    this.labels = on;
    this.requestDraw();
  }

  /**
   * Live motion: between feed updates, move each airborne aircraft along its track at its
   * ground speed (dead reckoning), redrawing ~20 times a second.
   */
  setLiveMotion(on: boolean) {
    this.liveMotion = on;
    window.clearInterval(this.motionTimer);
    this.motionTimer = on ? window.setInterval(this.requestDraw, 50) : 0;
    this.requestDraw();
  }

  onAdd(map: L.Map) {
    this.canvas = L.DomUtil.create('canvas', 'aircraft-canvas leaflet-zoom-animated');
    this.ctx = this.canvas.getContext('2d')!;
    map.getContainer().appendChild(this.canvas);
    this.resize();
    this.offMode = onTrailColorMode(() => this.requestDraw());
    return this; // Leaflet binds getEvents() itself on add/remove
  }

  private offMode: () => void = () => {};

  onRemove() {
    this.offMode();
    window.clearInterval(this.motionTimer);
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.canvas.remove();
    return this;
  }

  getEvents(): { [name: string]: L.LeafletEventHandlerFn } {
    return {
      move: this.requestDraw,
      zoomanim: this.onZoomAnim,
      zoomend: this.onZoomEnd,
      resize: this.resize,
      mousemove: this.onMouseMove,
      mouseout: this.onMouseOut,
    } as unknown as { [name: string]: L.LeafletEventHandlerFn };
  }

  // ---- map event handlers --------------------------------------------------------------

  /** Scale/translate the existing bitmap in sync with Leaflet's CSS zoom animation. */
  private onZoomAnim = (e: L.ZoomAnimEvent) => {
    const map = this._map;
    this.animatingZoom = true;
    const scale = map.getZoomScale(e.zoom, map.getZoom());
    const origin = map.containerPointToLatLng([0, 0]);
    const size = map.getSize();
    const offset = map
      .project(origin, e.zoom)
      .subtract(map.project(e.center, e.zoom))
      .add(size.divideBy(2));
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

  private onMouseMove = (e: L.LeafletMouseEvent) => {
    const idx = this.hitTest(e.containerPoint);
    if (idx === this.hoveredIdx) return;
    this.hoveredIdx = idx;
    this.requestDraw();
  };

  private onMouseOut = () => {
    if (this.hoveredIdx === -1) return;
    this.hoveredIdx = -1;
    this.requestDraw();
  };

  // ---- rendering -----------------------------------------------------------------------

  private requestDraw = () => {
    if (this.frame || !this._map) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.animatingZoom) this.draw();
    });
  };

  private hitTest(p: L.Point): number {
    let best = -1;
    let bestD = HIT_RADIUS * HIT_RADIUS;
    for (let i = 0; i < this.hitCount; i++) {
      const dx = this.hitX[i] - p.x;
      const dy = this.hitY[i] - p.y;
      const d = dx * dx + dy * dy;
      if (d <= bestD) {
        bestD = d;
        best = this.hitIdx[i];
      }
    }
    return best;
  }

  private reproject(zoom: number) {
    const n = this.aircraft.length;
    if (this.projX.length < n) {
      this.projX = new Float64Array(n);
      this.projY = new Float64Array(n);
      this.hitX = new Float32Array(n);
      this.hitY = new Float32Array(n);
      this.hitIdx = new Int32Array(n);
      this.velX = new Float32Array(n);
      this.velY = new Float32Array(n);
    }
    const worldPx = 256 * 2 ** zoom;
    for (let i = 0; i < n; i++) {
      const a = this.aircraft[i];
      const p = this._map.project([a.lat, a.lon], zoom);
      this.projX[i] = p.x;
      this.projY[i] = p.y;
      if (a.onGround || !a.velocity || a.track == null) {
        this.velX[i] = this.velY[i] = 0;
      } else {
        // Web Mercator: metres per world pixel shrink with cos(latitude).
        const mPerPx = (40_075_016.686 * Math.cos((a.lat * Math.PI) / 180)) / worldPx;
        const t = (a.track * Math.PI) / 180;
        this.velX[i] = (a.velocity * Math.sin(t)) / mPerPx;
        this.velY[i] = (-a.velocity * Math.cos(t)) / mPerPx;
      }
    }
    this.projZoom = zoom;
  }

  private draw() {
    const map = this._map;
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const zoom = map.getZoom();
    const size = map.getSize();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.projZoom !== zoom) this.reproject(zoom);

    // World-pixel coordinate of the container's top-left corner.
    const tl = map.containerPointToLayerPoint([0, 0]).add(map.getPixelOrigin());
    const worldPx = 256 * 2 ** zoom;
    const s = iconSize(zoom);
    const half = s / 2;
    const pad = s;

    let selectedIdx = -1;
    let n = 0;
    const nowSec = Date.now() / 1000;
    for (let i = 0; i < this.aircraft.length; i++) {
      // Seconds since this position was reported; extrapolate at most a minute ahead.
      const dt = this.liveMotion ? Math.min(60, Math.max(0, nowSec - this.aircraft[i].lastContact)) : 0;
      let x = this.projX[i] + this.velX[i] * dt - tl.x;
      // Wrap longitudes so aircraft show on whichever world copy is in view.
      x = ((((x + pad) % worldPx) + worldPx) % worldPx) - pad;
      const y = this.projY[i] + this.velY[i] * dt - tl.y;
      if (x > size.x + pad || y < -pad || y > size.y + pad) continue;

      this.hitX[n] = x;
      this.hitY[n] = y;
      this.hitIdx[n] = i;
      if (this.aircraft[i].icao24 === this.selectedId) selectedIdx = n;
      n++;
    }
    this.hitCount = n;

    // Trails under the aircraft: faint for all (if on and not too many), bold for the selection.
    if (this.allTrails && n <= 2500) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (let k = 0; k < n; k++) {
        if (k === selectedIdx) continue;
        const i = this.hitIdx[k];
        this.drawTrail(this.aircraft[i], this.hitX[k], this.hitY[k], this.projX[i] - tl.x, worldPx, tl, false);
      }
    }
    if (selectedIdx >= 0) {
      const i = this.hitIdx[selectedIdx];
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawTrail(this.aircraft[i], this.hitX[selectedIdx], this.hitY[selectedIdx], this.projX[i] - tl.x, worldPx, tl, true);
    }

    for (let k = 0; k < n; k++) {
      if (k !== selectedIdx) this.drawPlane(this.aircraft[this.hitIdx[k]], this.hitX[k], this.hitY[k], s, half, dpr);
    }

    const showLabels = this.labels && zoom >= LABEL_MIN_ZOOM && n <= LABEL_MAX_COUNT;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '600 10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    if (showLabels) {
      for (let k = 0; k < n; k++) {
        if (k !== selectedIdx) this.drawLabel(this.aircraft[this.hitIdx[k]], this.hitX[k], this.hitY[k], half, false);
      }
    }

    if (this.hoveredIdx >= 0 && this.aircraft[this.hoveredIdx]?.icao24 !== this.selectedId) {
      const k = this.indexOnScreen(this.hoveredIdx);
      if (k >= 0) this.drawLabel(this.aircraft[this.hoveredIdx], this.hitX[k], this.hitY[k], half, true);
    }

    if (selectedIdx >= 0) {
      const a = this.aircraft[this.hitIdx[selectedIdx]];
      const x = this.hitX[selectedIdx];
      const y = this.hitY[selectedIdx];
      this.drawSelection(a, x, y, s, dpr);
    }
  }

  /**
   * Trail from recorded positions to where the aircraft is drawn now. `x0` is the aircraft's
   * unwrapped screen x, so the trail follows it onto whichever world copy is in view.
   */
  private drawTrail(a: Aircraft, x: number, y: number, x0: number, worldPx: number, tl: L.Point, bold: boolean) {
    const t = getTrail(a.icao24);
    if (!t || t.pts.length < 4) return;
    const ctx = this.ctx;
    const shift = Math.round((x - x0) / worldPx) * worldPx; // which world copy, ignoring live motion
    const pts = t.pts;
    // Unwrap longitudes back from the newest point, so a flight across the date line stays
    // one continuous line next to the aircraft.
    const n = pts.length / 4;
    const ux = new Float64Array(n);
    ux[n - 1] = pts[(n - 1) * 4];
    for (let i = n - 2; i >= 0; i--) {
      let v = pts[i * 4];
      while (v - ux[i + 1] > 0.5) v -= 1;
      while (v - ux[i + 1] < -0.5) v += 1;
      ux[i] = v;
    }
    const sx = (k: number) => ux[k / 4] * worldPx - tl.x + shift;
    const sy = (k: number) => pts[k + 1] * worldPx - tl.y;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (!bold) {
      ctx.beginPath();
      ctx.moveTo(sx(0), sy(0));
      for (let k = 4; k < pts.length; k += 4) ctx.lineTo(sx(k), sy(k));
      ctx.lineTo(x, y);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = altitudeColor(a.baroAltitude, a.onGround);
      ctx.globalAlpha = 0.4;
      ctx.stroke();
      ctx.globalAlpha = 1;
      return;
    }
    // Selected: the whole flight since takeoff, dark casing, then coloured by altitude flown
    // (consecutive segments of one colour drawn as one path).
    ctx.beginPath();
    ctx.moveTo(sx(0), sy(0));
    for (let k = 4; k < pts.length; k += 4) ctx.lineTo(sx(k), sy(k));
    ctx.lineTo(x, y);
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(3,6,12,0.6)';
    ctx.stroke();
    ctx.lineWidth = 3;
    const mode = getTrailColorMode();
    let color = '';
    for (let k = 0; k < pts.length; k += 4) {
      const c = segmentColor(mode, pts, k);
      if (c !== color) {
        if (color) ctx.stroke();
        color = c;
        ctx.strokeStyle = c;
        ctx.beginPath();
        ctx.moveTo(sx(k), sy(k));
      }
      const last = k + 4 >= pts.length;
      ctx.lineTo(last ? x : sx(k + 4), last ? y : sy(k + 4));
    }
    if (color) ctx.stroke();
  }

  private indexOnScreen(aircraftIdx: number): number {
    for (let k = 0; k < this.hitCount; k++) if (this.hitIdx[k] === aircraftIdx) return k;
    return -1;
  }

  private drawPlane(a: Aircraft, x: number, y: number, s: number, half: number, dpr: number) {
    const rad = ((a.track ?? 0) * Math.PI) / 180;
    const cos = Math.cos(rad) * dpr;
    const sin = Math.sin(rad) * dpr;
    this.ctx.setTransform(cos, sin, -sin, cos, x * dpr, y * dpr);
    const shape = shapeFor(a);
    const k = SHAPE_SCALE[shape];
    this.ctx.drawImage(sprite(shape, altitudeColor(a.baroAltitude, a.onGround)), -half * k, -half * k, s * k, s * k);
  }

  private drawLabel(a: Aircraft, x: number, y: number, half: number, emphasised: boolean) {
    const text = a.callsign ?? a.icao24.toUpperCase();
    const ctx = this.ctx;
    const tx = x + half + 4;
    if (emphasised) {
      const w = ctx.measureText(text).width;
      ctx.fillStyle = 'rgba(8,14,26,0.85)';
      ctx.beginPath();
      ctx.roundRect(tx - 4, y - 9, w + 8, 18, 4);
      ctx.fill();
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(3,6,12,0.85)';
    ctx.strokeText(text, tx, y);
    ctx.fillStyle = emphasised ? '#ffffff' : 'rgba(214,226,245,0.85)';
    ctx.fillText(text, tx, y);
  }

  private drawSelection(a: Aircraft, x: number, y: number, s: number, dpr: number) {
    const ctx = this.ctx;
    const map = this._map;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 3-minute projected track from current ground speed + track.
    if (!a.onGround && a.velocity && a.track != null) {
      const ahead = destination(a.lat, a.lon, a.track, a.velocity * PREDICT_SECONDS);
      const p0 = map.latLngToContainerPoint([a.lat, a.lon]);
      const p1 = map.latLngToContainerPoint(ahead);
      ctx.strokeStyle = 'rgba(54,227,196,0.85)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (p1.x - p0.x), y + (p1.y - p0.y));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Halo + ring.
    const r = s * 0.95;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 1.6);
    g.addColorStop(0, 'rgba(54,227,196,0.35)');
    g.addColorStop(1, 'rgba(54,227,196,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#36e3c4';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();

    const big = s * 1.3;
    this.drawPlane(a, x, y, big, big / 2, dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawLabel(a, x + 4, y, big / 2, true);
  }
}
