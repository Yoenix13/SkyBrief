import type { GroundPosition } from '../map/AirportLayoutLayer';
import type { GpsFix, GpsState } from '../hooks/useGpsTrack';

interface Props {
  state: GpsState;
  fix: GpsFix | null;
  error: string | null;
  ground: GroundPosition | null;
  following: boolean;
  onRecentre: () => void;
  onStop: () => void;
}

const pad3 = (n: number) => String(Math.round(n) % 360).padStart(3, '0');

/**
 * Own-ship card while taxi mode is on: ground speed, track, GPS accuracy, where on the airport
 * the device is (taxiway, runway, stand) and what is close ahead. A situational-awareness aid
 * only: the data is OpenStreetMap, not an approved airport moving map.
 */
export function TaxiCard({ state, fix, error, ground, following, onRecentre, onStop }: Props) {
  const warn = ground?.onRunway ? 'danger' : ground?.ahead ? 'caution' : null;
  return (
    <section className={`taxi glass ${warn ? `taxi--${warn}` : ''}`} aria-label="GPS taxi position" aria-live="polite">
      <header className="taxi__head">
        <span className={`taxi__dot taxi__dot--${state}`} aria-hidden />
        <strong>Taxi · GPS</strong>
        <span className="taxi__acc">{fix ? `±${Math.round(fix.accuracyM)} m` : state === 'waiting' ? 'Waiting for GPS…' : ''}</span>
        <button className="taxi__stop" onClick={onStop} title="Stop following my GPS position">
          Stop
        </button>
      </header>

      {fix && (
        <div className="taxi__nums">
          <div>
            <span>GS</span>
            <b>{fix.speedKt == null ? '—' : Math.round(fix.speedKt)}</b>
            <small>kt</small>
          </div>
          <div>
            <span>TRK</span>
            <b>{fix.trackDeg == null ? '—' : pad3(fix.trackDeg)}</b>
            <small>°T</small>
          </div>
          <div>
            <span>ALT</span>
            <b>{fix.altM == null ? '—' : Math.round(fix.altM * 3.28084).toLocaleString()}</b>
            <small>ft</small>
          </div>
        </div>
      )}

      {fix && (
        <div className="taxi__where">
          {ground ? (
            <>
              <span className="taxi__on">{ground.on ?? 'Off the mapped surfaces'}</span>
              {ground.onRunway && <span className="taxi__alert taxi__alert--danger">ON RUNWAY</span>}
              {ground.ahead && <span className="taxi__alert taxi__alert--caution">{ground.ahead}</span>}
            </>
          ) : (
            <span className="taxi__on taxi__on--dim">Zoom in on an airport to see its taxiways</span>
          )}
        </div>
      )}

      {error && state !== 'on' && <p className="taxi__error">{error}</p>}
      {fix && fix.accuracyM > 30 && <p className="taxi__error">GPS accuracy is poor (±{Math.round(fix.accuracyM)} m): position on the taxiway may be wrong.</p>}

      <footer className="taxi__foot">
        {!following && fix && (
          <button className="taxi__recentre" onClick={onRecentre}>
            Re-centre
          </button>
        )}
        <span>Not for navigation · OpenStreetMap data</span>
      </footer>
    </section>
  );
}
