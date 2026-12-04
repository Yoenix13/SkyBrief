import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Continuous position from the device's GPS (browser Geolocation, high accuracy), for the
 * own-ship symbol while taxiing. Ground speed and track come from the device when it reports
 * them, otherwise from the last positions (only once it has moved further than the GPS error,
 * so the arrow doesn't spin while standing still).
 */

export interface GpsFix {
  lat: number;
  lon: number;
  accuracyM: number;
  /** Knots, null if unknown. */
  speedKt: number | null;
  /** True track in degrees, null if unknown or standing still. */
  trackDeg: number | null;
  /** GPS altitude in metres, if the device reports it. */
  altM: number | null;
  at: number;
}

export type GpsState = 'off' | 'waiting' | 'on' | 'error';

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

function move(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const dy = rad(b.lat - a.lat) * R;
  const dx = rad(b.lon - a.lon) * R * Math.cos(rad(a.lat));
  return { dist: Math.hypot(dx, dy), track: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 };
}

export function useGpsTrack() {
  const [state, setState] = useState<GpsState>('off');
  const [fix, setFix] = useState<GpsFix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const watch = useRef<number | null>(null);
  const anchor = useRef<{ lat: number; lon: number; at: number } | null>(null);
  const lastTrack = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (watch.current != null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
    anchor.current = null;
    lastTrack.current = null;
    setState('off');
    setFix(null);
  }, []);

  const start = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setError('This device or browser has no location service.');
      return setState('error');
    }
    if (watch.current != null) return;
    setError(null);
    setState('waiting');
    watch.current = navigator.geolocation.watchPosition(
      (pos) => {
        const c = pos.coords;
        const here = { lat: c.latitude, lon: c.longitude, at: pos.timestamp };
        let speedKt = c.speed != null && Number.isFinite(c.speed) ? c.speed * 1.943844 : null;
        let trackDeg = c.heading != null && Number.isFinite(c.heading) && (c.speed ?? 0) > 0.5 ? c.heading : null;
        // Work out what the device didn't report from movement beyond the GPS error.
        const a = anchor.current;
        if (!a) anchor.current = here;
        else {
          const m = move(a, here);
          const dt = (here.at - a.at) / 1000;
          if (m.dist > Math.max(5, c.accuracy * 0.6) && dt > 0) {
            speedKt ??= (m.dist / dt) * 1.943844;
            trackDeg ??= m.track;
            anchor.current = here;
          } else if (dt > 10) {
            speedKt ??= 0;
            anchor.current = { ...a, at: here.at - 5000 };
          }
        }
        if (trackDeg != null) lastTrack.current = trackDeg;
        else if ((speedKt ?? 0) >= 1) trackDeg = lastTrack.current;
        setFix({
          lat: here.lat,
          lon: here.lon,
          accuracyM: c.accuracy,
          speedKt,
          trackDeg,
          altM: c.altitude ?? null,
          at: here.at,
        });
        setState('on');
      },
      (err) => {
        setError(
          err.code === err.PERMISSION_DENIED
            ? 'Location access is blocked: allow it for this site in your browser settings.'
            : 'No GPS position yet. Outdoors, with a clear view of the sky, works best.',
        );
        if (err.code === err.PERMISSION_DENIED) {
          if (watch.current != null) navigator.geolocation.clearWatch(watch.current);
          watch.current = null;
          setState('error');
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    );
  }, []);

  useEffect(() => () => {
    if (watch.current != null) navigator.geolocation.clearWatch(watch.current);
  }, []);

  return { state, fix, error, start, stop };
}
