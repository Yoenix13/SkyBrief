import L from "leaflet";
import {
  fetchSigmets,
  fetchStations,
  type Sigmet,
  type Station,
} from "../api/metar";
import { bilinear, fetchGrid, sample, type Grid } from "../weather/grid";
import {
  CATEGORY_COLORS,
  CATEGORY_NAMES,
  SIGMET_COLORS,
  SIGMET_NAMES,
  colorAt,
  levelLabel,
  modeInfo,
  type FieldSpec,
  type WxLevel,
  type WxMode,
} from "../weather/modes";
import { resetWx, setWx } from "../weather/store";
import { WeatherRadar } from "./weather";

/**
 * Every weather mode on the map:
 *  - model fields (wind, temperature, clouds…): a colour image interpolated from an
 *    Open-Meteo grid, numbers on top, and for wind, particles that drift with it;
 *  - flight categories: one dot per METAR station;
 *  - SIGMETs: hazard areas;
 *  - radar: RainViewer tiles (WeatherRadar).
 * Both canvases sit in a pane between the basemap and the map labels.
 */

const SCALE = 3; // field image resolution: one value per 3×3 screen pixels
const RELOAD_MS = 5 * 60_000;
const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

type Arr = Float32Array;

export class WeatherLayer {
  private pane: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private pcanvas: HTMLCanvasElement;
  private pctx: CanvasRenderingContext2D;
  private img = document.createElement("canvas");
  private radar: WeatherRadar;

  private mode: WxMode = "off";
  private level: WxLevel = "sfc";
  private spec: FieldSpec | null = null;
  private grid: Grid | null = null;
  private gridMode = "";
  private ctrl: AbortController | null = null;
  private fetchTimer = 0;
  private reloadTimer = 0;
  private frame = 0;
  private bounds: L.LatLngBounds | null = null;

  // Screen-aligned field values from the last draw (low resolution), for particles and hover.
  private fw = 0;
  private fh = 0;
  private fv: Arr = new Float32Array(0);
  private fu: Arr = new Float32Array(0);
  private fvv: Arr = new Float32Array(0);
  private lut = new Uint8ClampedArray(0);
  private lutLo = 0;
  private lutHi = 1;

  private stations: Station[] = [];
  private sigmets: Sigmet[] = [];

  // Wind particles.
  private px = new Float32Array(0);
  private py = new Float32Array(0);
  private page = new Float32Array(0);
  private anim = 0;
  private moving = false;
  private dead = false;

  constructor(private map: L.Map) {
    this.pane = map.getPane("wxfield") ?? map.createPane("wxfield");
    this.pane.style.zIndex = "350"; // above the basemap and day/night, below labels (400)
    this.pane.style.pointerEvents = "none";
    this.canvas = L.DomUtil.create(
      "canvas",
      "wx-canvas leaflet-zoom-animated",
      this.pane,
    );
    this.pcanvas = L.DomUtil.create(
      "canvas",
      "wx-canvas leaflet-zoom-animated",
      this.pane,
    );
    this.ctx = this.canvas.getContext("2d")!;
    this.pctx = this.pcanvas.getContext("2d")!;
    this.radar = new WeatherRadar(
      map,
      (t) =>
        this.mode === "radar" &&
        setWx({ time: t, status: t ? "ready" : "loading" }),
    );
    map.on("moveend", this.onMoveEnd);
    map.on("movestart", this.onMoveStart);
    map.on("move", this.requestDraw);
    map.on("zoomanim", this.onZoomAnim);
    map.on("resize", this.onResize);
    this.onResize();
  }

  destroy() {
    this.setMode("off", this.level);
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.dead = true;
    this.map.off("moveend", this.onMoveEnd);
    this.map.off("movestart", this.onMoveStart);
    this.map.off("move", this.requestDraw);
    this.map.off("zoomanim", this.onZoomAnim);
    this.map.off("resize", this.onResize);
    this.canvas.remove();
    this.pcanvas.remove();
  }

  setMode(mode: WxMode, level: WxLevel) {
    if (mode === this.mode && level === this.level) return;
    const modeChanged = mode !== this.mode;
    this.mode = mode;
    this.level = level;
    const info = modeInfo(mode);
    this.spec = info?.field ?? null;
    this.ctrl?.abort();
    window.clearTimeout(this.fetchTimer);
    window.clearInterval(this.reloadTimer);
    this.stopParticles();
    if (modeChanged) resetWx();
    else setWx({ hover: null });

    if (mode === "radar") void this.radar.enable();
    else this.radar.disable();

    if (mode === "off" || mode === "radar") {
      this.grid = null;
      this.clear();
      return;
    }
    if (this.spec) {
      const key = `${mode}|${level}`;
      if (this.gridMode !== key) this.grid = null;
      this.clear();
      this.scheduleFetch(0);
    } else {
      this.grid = null;
      this.clear();
      void this.loadObserved();
      this.reloadTimer = window.setInterval(
        () => void this.loadObserved(),
        RELOAD_MS,
      );
    }
  }

  /** Text for the value under the cursor, or null. */
  hover(p: L.Point, ll: L.LatLng) {
    if (this.mode === "off" || this.mode === "radar") return;
    setWx({ hover: this.describe(p, ll) });
  }

  clearHover() {
    setWx({ hover: null });
  }

  // ---- data ----------------------------------------------------------------------------

  private scheduleFetch(delay: number) {
    window.clearTimeout(this.fetchTimer);
    if (this.dead) return;
    this.fetchTimer = window.setTimeout(() => void this.loadField(), delay);
  }

  private async loadField() {
    const spec = this.spec;
    if (!spec) return;
    const mode = this.mode;
    const level = this.level;
    this.ctrl?.abort();
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    const b = this.map.getBounds();
    // Lon span of what is visible (Leaflet may report > 360 when zoomed far out).
    const west = b.getWest();
    const east = Math.min(b.getEast(), west + 360);
    setWx({ status: "loading", message: null });
    try {
      const g = await fetchGrid(
        spec.vars(level),
        {
          south: Math.max(-85, b.getSouth()),
          north: Math.min(85, b.getNorth()),
          west,
          east,
        },
        ctrl.signal,
        (partial) => {
          if (ctrl.signal.aborted) return;
          this.setGrid(partial, mode, level);
        },
      );
      if (ctrl.signal.aborted) return;
      this.setGrid(g, mode, level);
      setWx({ status: "ready", time: g.time, message: null });
      if (mode === "wind") this.startParticles();
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setWx({
        status: "error",
        message: e instanceof Error ? e.message : "Weather data unavailable",
      });
    }
  }

  private setGrid(g: Grid, mode: WxMode, level: WxLevel) {
    // Wind arrives as speed + direction; interpolate it as east/north components instead.
    if (mode === "wind" && g.values.length === 2) {
      const [s, d] = g.values;
      const u = new Float32Array(s.length);
      const v = new Float32Array(s.length);
      for (let i = 0; i < s.length; i++) {
        const rad = (d[i] * Math.PI) / 180;
        u[i] = -s[i] * Math.sin(rad); // direction is where the wind comes FROM
        v[i] = -s[i] * Math.cos(rad);
      }
      g = { ...g, values: [u, v] };
    }
    this.grid = g;
    this.gridMode = `${mode}|${level}`;
    this.requestDraw();
  }

  private async loadObserved() {
    const mode = this.mode;
    this.ctrl?.abort();
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    setWx({ status: "loading", message: null });
    try {
      if (mode === "categories") {
        this.stations = await fetchStations(ctrl.signal);
        if (ctrl.signal.aborted) return;
        setWx({
          status: "ready",
          count: this.stations.length,
          time: Math.max(0, ...this.stations.map((s) => s.obs)),
        });
      } else if (mode === "sigmets") {
        this.sigmets = await fetchSigmets(ctrl.signal);
        if (ctrl.signal.aborted) return;
        setWx({
          status: "ready",
          count: this.sigmets.length,
          time: Math.round(Date.now() / 1000),
        });
      }
      this.requestDraw();
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setWx({
        status: "error",
        message: e instanceof Error ? e.message : "Weather data unavailable",
      });
    }
  }

  // ---- map events ----------------------------------------------------------------------

  private onMoveStart = () => {
    this.moving = true;
    this.stopParticles();
  };

  private onMoveEnd = () => {
    this.moving = false;
    this.requestDraw();
    if (this.spec) this.scheduleFetch(350);
    else if (this.mode === "wind") this.startParticles();
  };

  private onZoomAnim = (e: L.ZoomAnimEvent) => {
    if (!this.bounds) return;
    const scale = this.map.getZoomScale(e.zoom);
    // Same maths Leaflet uses for image overlays.
    const m = this.map as unknown as {
      _latLngBoundsToNewLayerBounds(
        b: L.LatLngBounds,
        z: number,
        c: L.LatLng,
      ): L.Bounds;
    };
    const offset = m._latLngBoundsToNewLayerBounds(
      this.bounds,
      e.zoom,
      e.center,
    ).min!;
    L.DomUtil.setTransform(this.canvas, offset, scale);
    L.DomUtil.setTransform(this.pcanvas, offset, scale);
  };

  private onResize = () => {
    const size = this.map.getSize();
    const dpr = window.devicePixelRatio || 1;
    for (const c of [this.canvas, this.pcanvas]) {
      c.width = Math.round(size.x * dpr);
      c.height = Math.round(size.y * dpr);
      c.style.width = `${size.x}px`;
      c.style.height = `${size.y}px`;
    }
    this.requestDraw();
  };

  private requestDraw = () => {
    if (this.frame || this.dead) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  };

  // ---- drawing -------------------------------------------------------------------------

  private clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.pctx.setTransform(1, 0, 0, 1, 0, 0);
    this.pctx.clearRect(0, 0, this.pcanvas.width, this.pcanvas.height);
    this.fv = new Float32Array(0);
  }

  private draw() {
    const map = this.map;
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(this.canvas, topLeft);
    L.DomUtil.setPosition(this.pcanvas, topLeft);
    this.bounds = map.getBounds();
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.spec && this.grid) this.drawField(this.spec, this.grid);
    else if (this.mode === "categories") this.drawStations();
    else if (this.mode === "sigmets") this.drawSigmets();
  }

  /** Screen → lat/lon helpers for the current view. */
  private view() {
    const map = this.map;
    const zoom = map.getZoom();
    const worldPx = 256 * 2 ** zoom;
    const origin = map
      .containerPointToLayerPoint([0, 0])
      .add(map.getPixelOrigin());
    const size = map.getSize();
    const project = (lat: number, lon: number) => {
      const s = Math.sin(
        (Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180,
      );
      return [
        ((lon + 180) / 360) * worldPx - origin.x,
        (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * worldPx -
          origin.y,
      ];
    };
    return { zoom, worldPx, origin, size, project };
  }

  private buildLut(spec: FieldSpec) {
    const lo = spec.stops[0][0];
    const hi = spec.stops[spec.stops.length - 1][0];
    const n = 512;
    const lut = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
      const c = colorAt(spec.stops, lo + ((hi - lo) * i) / (n - 1));
      lut.set(c, i * 4);
    }
    this.lut = lut;
    this.lutLo = lo;
    this.lutHi = hi;
  }

  private drawField(spec: FieldSpec, g: Grid) {
    const { worldPx, origin, size, project } = this.view();
    const W = Math.ceil(size.x / SCALE);
    const H = Math.ceil(size.y / SCALE);
    const isWind = this.mode === "wind";
    if (
      this.lut.length === 0 ||
      this.lutLo !== spec.stops[0][0] ||
      this.lutHi !== spec.stops[spec.stops.length - 1][0]
    )
      this.buildLut(spec);

    const val = new Float32Array(W * H);
    const u = isWind ? new Float32Array(W * H) : val;
    const v = isWind ? new Float32Array(W * H) : val;
    // Grid fractional column per screen column, row per screen row.
    const fcs = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      let lon = ((origin.x + x * SCALE) / worldPx) * 360 - 180;
      while (lon < g.lon0) lon += 360;
      while (lon > g.lon0 + 360) lon -= 360;
      fcs[x] = (lon - g.lon0) / g.step;
    }
    const conv = spec.convert;
    for (let y = 0; y < H; y++) {
      const my = Math.PI * (1 - (2 * (origin.y + y * SCALE)) / worldPx);
      const lat = (Math.atan(Math.sinh(my)) * 180) / Math.PI;
      const fr = (lat - g.lat0) / g.step;
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (isWind) {
          const a = bilinear(g.values[0], g.rows, g.cols, fr, fcs[x]);
          const b = bilinear(g.values[1], g.rows, g.cols, fr, fcs[x]);
          u[i] = a;
          v[i] = b;
          val[i] = Math.hypot(a, b);
        } else {
          const raw = bilinear(g.values[0], g.rows, g.cols, fr, fcs[x]);
          val[i] = conv ? conv(raw) : raw;
        }
      }
    }
    this.fw = W;
    this.fh = H;
    this.fv = val;
    this.fu = u;
    this.fvv = v;

    // Colour.
    const im = new ImageData(W, H);
    const d = im.data;
    const lut = this.lut;
    const span = this.lutHi - this.lutLo;
    for (let i = 0; i < W * H; i++) {
      const value = val[i];
      if (!(value === value)) continue; // NaN: not loaded yet
      let k = Math.round(((value - this.lutLo) / span) * 511);
      k = k < 0 ? 0 : k > 511 ? 511 : k;
      const o = i * 4;
      d[o] = lut[k * 4];
      d[o + 1] = lut[k * 4 + 1];
      d[o + 2] = lut[k * 4 + 2];
      d[o + 3] = Math.round(lut[k * 4 + 3] * 0.72);
    }
    this.img.width = W;
    this.img.height = H;
    this.img.getContext("2d")!.putImageData(im, 0, 0);
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.img, 0, 0, W * SCALE, H * SCALE);

    // Contour lines (isobars, the 0 °C line) as smooth vectors: marching squares.
    if (spec.contour !== undefined) {
      const levels: number[] = [];
      if (spec.contour === 0) levels.push(0);
      else {
        let lo = Infinity;
        let hi = -Infinity;
        for (const x of val)
          if (x === x) ((lo = Math.min(lo, x)), (hi = Math.max(hi, x)));
        for (
          let l = Math.ceil(lo / spec.contour) * spec.contour;
          l <= hi;
          l += spec.contour
        )
          levels.push(l);
      }
      ctx.beginPath();
      for (const level of levels) contour(val, W, H, level, SCALE, ctx);
      ctx.lineWidth = spec.contour === 0 ? 1.6 : 1.1;
      ctx.strokeStyle =
        spec.contour === 0 ? "rgba(245,250,255,0.9)" : "rgba(235,242,252,0.55)";
      ctx.stroke();
    }

    // Numbers at grid points, spaced so they never crowd.
    if (spec.labels) {
      const stepPx = (g.step / 360) * worldPx;
      const stride = Math.max(1, Math.ceil(110 / stepPx));
      ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(4,8,16,0.75)";
      ctx.fillStyle = "#f2f6fc";
      const r0 =
        Math.ceil(Math.round(g.lat0 / g.step) / stride) * stride -
        Math.round(g.lat0 / g.step);
      const c0 =
        Math.ceil(Math.round(g.lon0 / g.step) / stride) * stride -
        Math.round(g.lon0 / g.step);
      for (let r = Math.max(0, r0); r < g.rows; r += stride) {
        for (let c = Math.max(0, c0); c < g.cols; c += stride) {
          const lat = g.lat0 + r * g.step;
          const lon = g.lon0 + c * g.step;
          let value: number;
          if (isWind)
            value = Math.hypot(
              g.values[0][r * g.cols + c],
              g.values[1][r * g.cols + c],
            );
          else {
            const raw = g.values[0][r * g.cols + c];
            value = conv ? conv(raw) : raw;
          }
          if (!Number.isFinite(value)) continue;
          for (const shift of [-360, 0, 360]) {
            const [sx, sy] = project(lat, lon + shift);
            if (sx < -20 || sy < -10 || sx > size.x + 20 || sy > size.y + 10)
              continue;
            const t = spec.format(value);
            ctx.strokeText(t, sx, sy);
            ctx.fillText(t, sx, sy);
          }
        }
      }
    }
  }

  private drawStations() {
    const { zoom, size, project } = this.view();
    const ctx = this.ctx;
    const r = zoom < 5 ? 2.6 : zoom < 7 ? 3.6 : 4.6;
    const labels = zoom >= 7;
    ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = "middle";
    // Worst conditions drawn last so they stay visible where dots overlap.
    const order = [...this.stations].sort((a, b) => a.cat - b.cat);
    for (const s of order) {
      for (const shift of [-360, 0, 360]) {
        const [x, y] = project(s.lat, s.lon + shift);
        if (x < -10 || y < -10 || x > size.x + 10 || y > size.y + 10) continue;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = s.cat >= 0 ? CATEGORY_COLORS[s.cat] : "#7d8799";
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "rgba(3,6,12,0.85)";
        ctx.stroke();
        if (labels) {
          ctx.lineWidth = 3;
          ctx.strokeText(s.id, x + r + 3, y);
          ctx.fillStyle = "#dfe7f2";
          ctx.fillText(s.id, x + r + 3, y);
        }
        // Wind stick pointing where the wind comes from, longer = stronger.
        if (zoom >= 6 && s.wdir != null && (s.wspd ?? 0) >= 3) {
          const len = r + 4 + Math.min(18, (s.wspd ?? 0) * 0.6);
          const a = (s.wdir * Math.PI) / 180;
          ctx.beginPath();
          ctx.moveTo(x + Math.sin(a) * r, y - Math.cos(a) * r);
          ctx.lineTo(x + Math.sin(a) * len, y - Math.cos(a) * len);
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = "rgba(230,236,245,0.8)";
          ctx.stroke();
        }
      }
    }
  }

  /** Polygon rings for a SIGMET in screen space (unwrapped across the antimeridian, 3 world copies). */
  private sigmetRings(
    s: Sigmet,
    project: (lat: number, lon: number) => number[],
  ): number[][][] {
    const lons: number[] = [];
    let prev = s.coords[0][1];
    for (const [, lon] of s.coords) {
      let l = lon;
      while (l - prev > 180) l -= 360;
      while (l - prev < -180) l += 360;
      lons.push(l);
      prev = l;
    }
    return [-360, 0, 360].map((shift) =>
      s.coords.map(([lat], i) => project(lat, lons[i] + shift)),
    );
  }

  private drawSigmets() {
    const { size, project } = this.view();
    const ctx = this.ctx;
    ctx.font = '700 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const s of this.sigmets) {
      const color = SIGMET_COLORS[s.hazard] ?? "#c0c8d6";
      for (const ring of this.sigmetRings(s, project)) {
        const xs = ring.map((p) => p[0]);
        const ys = ring.map((p) => p[1]);
        if (
          Math.max(...xs) < 0 ||
          Math.min(...xs) > size.x ||
          Math.max(...ys) < 0 ||
          Math.min(...ys) > size.y
        )
          continue;
        ctx.beginPath();
        ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.fillStyle = `${color}2e`;
        ctx.fill();
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = color;
        ctx.stroke();
        ctx.setLineDash([]);
        const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
        const cy = ys.reduce((a, b) => a + b, 0) / ys.length;
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(4,8,16,0.8)";
        ctx.strokeText(s.hazard, cx, cy);
        ctx.fillStyle = color;
        ctx.fillText(s.hazard, cx, cy);
      }
    }
  }

  // ---- hover readout -------------------------------------------------------------------

  private describe(p: L.Point, ll: L.LatLng): string | null {
    if (this.spec && this.grid) {
      const g = this.grid;
      const lon = ll.lng;
      if (this.mode === "wind") {
        const u = sample(g, 0, ll.lat, lon);
        const v = sample(g, 1, ll.lat, lon);
        if (!Number.isFinite(u)) return null;
        const kt = Math.hypot(u, v);
        const from = ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;
        return `${levelLabel(this.level)} · from ${String(Math.round(from) % 360 || 360).padStart(3, "0")}° at ${nf.format(kt)} kt`;
      }
      const raw = sample(g, 0, ll.lat, lon);
      if (!Number.isFinite(raw)) return null;
      const value = this.spec.convert ? this.spec.convert(raw) : raw;
      const lvl = this.mode === "temp" ? `${levelLabel(this.level)} · ` : "";
      return `${lvl}${this.spec.format(value)} ${this.spec.unit}`;
    }
    if (this.mode === "categories") {
      let best: Station | null = null;
      let bestD = 12 * 12;
      const { project } = this.view();
      for (const s of this.stations) {
        for (const shift of [-360, 0, 360]) {
          const [x, y] = project(s.lat, s.lon + shift);
          const d = (x - p.x) ** 2 + (y - p.y) ** 2;
          if (d < bestD) ((bestD = d), (best = s));
        }
      }
      if (!best) return null;
      const parts = [
        `${best.id} · ${best.cat >= 0 ? CATEGORY_NAMES[best.cat] : "no category"}`,
        best.wspd != null
          ? `wind ${best.wspd < 1 ? "calm" : `${best.wdir != null ? String(best.wdir).padStart(3, "0") + "°" : "VRB"} ${best.wspd} kt${best.gust ? ` G${best.gust}` : ""}`}`
          : null,
        best.vis != null ? `vis ${best.vis >= 10 ? "10+" : best.vis} SM` : null,
        `ceiling ${best.ceil != null ? `${nf.format(best.ceil)} ft` : "none"}`,
        best.temp != null ? `${Math.round(best.temp)} °C` : null,
      ];
      return parts.filter(Boolean).join(" · ");
    }
    if (this.mode === "sigmets") {
      const { project } = this.view();
      const hits = this.sigmets.filter((s) =>
        this.sigmetRings(s, project).some((ring) => inside(ring, p.x, p.y)),
      );
      if (!hits.length) return null;
      return hits
        .slice(0, 3)
        .map((s) => {
          const lv =
            s.base != null || s.top != null
              ? ` · ${flText(s.base) ?? "SFC"}–${flText(s.top) ?? "?"}`
              : "";
          const until = s.to
            ? ` · until ${new Date(s.to * 1000).toISOString().slice(11, 16)}Z`
            : "";
          return `${[s.qualifier && !/^ERUPTION|^severity/i.test(s.qualifier) ? s.qualifier : null, SIGMET_NAMES[s.hazard] ?? s.hazard].filter(Boolean).join(" ")}${lv}${until}${s.fir ? ` · ${s.fir}` : ""}`;
        })
        .join("\n");
    }
    return null;
  }

  // ---- wind particles ------------------------------------------------------------------

  private startParticles() {
    if (this.mode !== "wind" || this.moving || this.anim) return;
    if (!this.fv.length) this.draw(); // the field must be on screen to move particles with it
    if (!this.fv.length) return;
    const size = this.map.getSize();
    const n = Math.min(2600, Math.round((size.x * size.y) / 450));
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.page = new Float32Array(n);
    for (let i = 0; i < n; i++) this.respawn(i, size, true);
    const reduce = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduce) return;
    const tick = () => {
      this.anim = requestAnimationFrame(tick);
      this.stepParticles();
    };
    this.anim = requestAnimationFrame(tick);
  }

  private stopParticles() {
    cancelAnimationFrame(this.anim);
    this.anim = 0;
    this.pctx.setTransform(1, 0, 0, 1, 0, 0);
    this.pctx.clearRect(0, 0, this.pcanvas.width, this.pcanvas.height);
  }

  private respawn(i: number, size: L.Point, randomAge = false) {
    this.px[i] = Math.random() * size.x;
    this.py[i] = Math.random() * size.y;
    this.page[i] = randomAge ? Math.random() * 80 : 0;
  }

  private stepParticles() {
    const ctx = this.pctx;
    const dpr = window.devicePixelRatio || 1;
    const size = this.map.getSize();
    const W = this.fw;
    const H = this.fh;
    if (!W) return;
    // Fade the previous trails.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = "rgba(0,0,0,0.9)";
    ctx.fillRect(0, 0, this.pcanvas.width, this.pcanvas.height);
    ctx.globalCompositeOperation = "source-over";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = "rgba(240,246,255,0.78)";
    ctx.beginPath();
    const k = 0.035; // pixels per frame per knot
    for (let i = 0; i < this.px.length; i++) {
      const x = this.px[i];
      const y = this.py[i];
      const gx = Math.min(W - 1, Math.max(0, Math.round(x / SCALE)));
      const gy = Math.min(H - 1, Math.max(0, Math.round(y / SCALE)));
      const u = this.fu[gy * W + gx];
      const v = this.fvv[gy * W + gx];
      if (!(u === u) || ++this.page[i] > 90) {
        this.respawn(i, size);
        continue;
      }
      const nx = x + u * k;
      const ny = y - v * k;
      ctx.moveTo(x, y);
      ctx.lineTo(nx, ny);
      this.px[i] = nx;
      this.py[i] = ny;
      if (nx < 0 || ny < 0 || nx > size.x || ny > size.y) this.respawn(i, size);
    }
    ctx.stroke();
  }
}

const flText = (ft: number | null) =>
  ft == null
    ? null
    : ft === 0
      ? "SFC"
      : `FL${String(Math.round(ft / 100)).padStart(3, "0")}`;

/**
 * Adds the `level` contour of a W×H value grid to the current path (marching squares),
 * scaling grid cells to `scale` screen pixels.
 */
function contour(
  v: Float32Array,
  W: number,
  H: number,
  level: number,
  scale: number,
  ctx: CanvasRenderingContext2D,
) {
  const t = (a: number, b: number) => (level - a) / (b - a);
  for (let y = 0; y + 1 < H; y++) {
    for (let x = 0; x + 1 < W; x++) {
      const i = y * W + x;
      const a = v[i]; // top-left
      const b = v[i + 1]; // top-right
      const c = v[i + W + 1]; // bottom-right
      const d = v[i + W]; // bottom-left
      if (!(a === a && b === b && c === c && d === d)) continue;
      const code =
        (a > level ? 8 : 0) |
        (b > level ? 4 : 0) |
        (c > level ? 2 : 0) |
        (d > level ? 1 : 0);
      if (code === 0 || code === 15) continue;
      // Crossing points on each edge (in grid units).
      const top = () => [x + t(a, b), y];
      const right = () => [x + 1, y + t(b, c)];
      const bottom = () => [x + t(d, c), y + 1];
      const left = () => [x, y + t(a, d)];
      const seg = (p: number[], q: number[]) => {
        ctx.moveTo(p[0] * scale, p[1] * scale);
        ctx.lineTo(q[0] * scale, q[1] * scale);
      };
      switch (code) {
        case 1:
        case 14:
          seg(left(), bottom());
          break;
        case 2:
        case 13:
          seg(bottom(), right());
          break;
        case 3:
        case 12:
          seg(left(), right());
          break;
        case 4:
        case 11:
          seg(top(), right());
          break;
        case 6:
        case 9:
          seg(top(), bottom());
          break;
        case 7:
        case 8:
          seg(left(), top());
          break;
        case 5:
          seg(left(), top());
          seg(bottom(), right());
          break;
        case 10:
          seg(top(), right());
          seg(left(), bottom());
          break;
      }
    }
  }
}

/** Point in polygon (ray casting), screen coordinates. */
function inside(ring: number[][], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      hit = !hit;
  }
  return hit;
}
