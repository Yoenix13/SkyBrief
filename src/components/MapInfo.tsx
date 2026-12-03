import { useEffect, useState } from 'react';
import type L from 'leaflet';

/**
 * Bottom-right readout: zoom buttons with the current zoom level, a scale bar in nautical
 * miles (and km), and the coordinates under the cursor.
 */

const NM = 1852;
const STEPS_NM = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
const MAX_BAR_PX = 110;

function scale(map: L.Map): { nm: number; px: number } {
  const size = map.getSize();
  const y = size.y / 2;
  const a = map.containerPointToLatLng([size.x / 2 - 50, y]);
  const b = map.containerPointToLatLng([size.x / 2 + 50, y]);
  const mPerPx = map.distance(a, b) / 100;
  const maxNm = (MAX_BAR_PX * mPerPx) / NM;
  const nm = [...STEPS_NM].reverse().find((s) => s <= maxNm) ?? STEPS_NM[0];
  return { nm, px: (nm * NM) / mPerPx };
}

function dm(v: number, pos: string, neg: string, degWidth: number) {
  const a = Math.abs(v);
  const d = Math.floor(a);
  const m = (a - d) * 60;
  return `${String(d).padStart(degWidth, '0')}°${m.toFixed(2).padStart(5, '0')}′${v >= 0 ? pos : neg}`;
}

export function MapInfo({ map, zoom }: { map: L.Map; zoom: number }) {
  const [bar, setBar] = useState(() => scale(map));
  const [cursor, setCursor] = useState<L.LatLng | null>(null);

  useEffect(() => {
    const update = () => setBar(scale(map));
    let frame = 0;
    const move = (e: L.LeafletMouseEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setCursor(e.latlng.wrap());
      });
    };
    const out = () => setCursor(null);
    map.on('zoomend moveend resize', update);
    map.on('mousemove', move);
    map.on('mouseout', out);
    update();
    return () => {
      cancelAnimationFrame(frame);
      map.off('zoomend moveend resize', update);
      map.off('mousemove', move);
      map.off('mouseout', out);
    };
  }, [map]);

  const min = map.getMinZoom();
  const max = map.getMaxZoom();
  const km = (bar.nm * NM) / 1000;

  return (
    <div className="mapinfo glass" aria-label="Map scale and zoom">
      {cursor && (
        <div className="mapinfo__coords mono" aria-label="Cursor position">
          {dm(cursor.lat, 'N', 'S', 2)} {dm(cursor.lng, 'E', 'W', 3)}
        </div>
      )}
      <div className="mapinfo__row">
        <div className="mapinfo__scale" title={`${bar.nm} NM ≈ ${km < 10 ? km.toFixed(1) : Math.round(km)} km`}>
          <div className="mapinfo__bar" style={{ width: `${bar.px}px` }} />
          <span className="mono">
            {bar.nm} NM · {km < 10 ? km.toFixed(1) : Math.round(km)} km
          </span>
        </div>
        <div className="zoom">
          <button className="zoom__btn" onClick={() => map.zoomOut()} disabled={zoom <= min} aria-label="Zoom out">
            −
          </button>
          <div className="zoom__level" title={`Zoom level ${zoom} of ${max}`}>
            <span className="zoom__label">ZOOM</span>
            <span className="mono">{zoom}</span>
            <span className="zoom__track" aria-hidden>
              <span style={{ width: `${((zoom - min) / (max - min)) * 100}%` }} />
            </span>
          </div>
          <button className="zoom__btn" onClick={() => map.zoomIn()} disabled={zoom >= max} aria-label="Zoom in">
            +
          </button>
        </div>
      </div>
    </div>
  );
}
