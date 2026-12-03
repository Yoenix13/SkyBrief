import { memo } from 'react';
import type { FeedStatus } from '../types';
import { useNow } from '../hooks/useNow';
import { ALTITUDE_LEGEND } from '../lib/units';

interface Props {
  count: number;
  status: FeedStatus;
  updatedAt: number | null;
  nextAt: number | null;
  error: string | null;
}

const STATUS_LABEL: Record<FeedStatus, string> = {
  connecting: 'CONNECTING',
  live: 'LIVE',
  stale: 'STALE',
  'rate-limited': 'RATE LIMITED',
  error: 'NO DATA',
};

export const Hud = memo(function Hud({ count, status, updatedAt, nextAt, error }: Props) {
  return (
    <>
      <div className="hud glass">
        <div className="brand">
          <svg viewBox="0 0 32 32" width="22" height="22" aria-hidden>
            <path
              fill="currentColor"
              d="M16 1.5c1.1 0 1.8 1.2 1.8 2.8v7.4l11.2 6.4v2.8l-11.2-3.4v6.9l3.1 2.4v2.3L16 27.6l-4.9 1.5v-2.3l3.1-2.4v-6.9L3 20.9v-2.8l11.2-6.4V4.3c0-1.6.7-2.8 1.8-2.8z"
            />
          </svg>
          <span>
            SKY<b>BRIEF</b>
          </span>
        </div>
        <div className="hud__divider" />
        <Readout label="Traffic" value={count.toLocaleString('en-US')} />
        <div className="hud__divider" />
        <Clocks updatedAt={updatedAt} nextAt={nextAt} />
        <div className="hud__divider" />
        <div className={`status status--${status}`} title={error ?? undefined}>
          <span className="dot" />
          {STATUS_LABEL[status]}
        </div>
      </div>

      <div className="legend glass" aria-label="Altitude colour legend">
        {ALTITUDE_LEGEND.map((l) => (
          <span key={l.label} className="legend__item">
            <i style={{ background: l.color }} />
            {l.label}
          </span>
        ))}
        <span className="legend__unit">ft</span>
      </div>
    </>
  );
});

function Readout({ label, value }: { label: string; value: string }) {
  return (
    <div className="readout">
      <div className="readout__label">{label}</div>
      <div className="readout__value">{value}</div>
    </div>
  );
}

/** UTC clock + refresh countdown; the only part of the HUD that ticks every second. */
function Clocks({ updatedAt, nextAt }: { updatedAt: number | null; nextAt: number | null }) {
  const now = useNow(1000);
  const utc = new Date(now).toISOString().slice(11, 19);
  const next = nextAt ? Math.max(0, Math.round((nextAt - now) / 1000)) : null;
  const age = updatedAt ? Math.round((now - updatedAt) / 1000) : null;
  return (
    <>
      <div className="readout">
        <div className="readout__label">UTC</div>
        <div className="readout__value">{utc}Z</div>
      </div>
      <div className="readout readout--hide-sm">
        <div className="readout__label">Updated</div>
        <div className="readout__value">{age == null ? '—' : `${age}s`}</div>
      </div>
      <div className="readout readout--hide-sm">
        <div className="readout__label">Next</div>
        <div className="readout__value">{next == null ? '—' : `${next}s`}</div>
      </div>
    </>
  );
}
