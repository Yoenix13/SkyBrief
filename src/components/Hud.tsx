import { memo } from 'react';
import type { FeedStatus } from '../types';
import { useNow } from '../hooks/useNow';
import { ALTITUDE_LEGEND } from '../lib/units';
import { Logo } from './Logo';

interface Props {
  count: number;
  /** Before filtering; equal to count when no filter is on. */
  total: number;
  status: FeedStatus;
  updatedAt: number | null;
  nextAt: number | null;
  /** Areas loaded in turn to cover the view (circle-based sources). */
  areas: number;
  complete: boolean;
  error: string | null;
}

const STATUS_LABEL: Record<FeedStatus, string> = {
  connecting: 'CONNECTING',
  live: 'LIVE',
  stale: 'STALE',
  'rate-limited': 'RATE LIMITED',
  error: 'NO DATA',
};

export const Hud = memo(function Hud({ count, total, status, updatedAt, nextAt, areas, complete, error }: Props) {
  return (
    <>
      <div className="hud glass">
        <div className="brand">
          <Logo size={28} />
          <span>
            SKY<b>BRIEF</b>
          </span>
        </div>
        <div className="hud__divider" />
        <Readout
          label={count === total ? 'Traffic' : 'Filtered'}
          value={count === total ? count.toLocaleString('en-US') : `${count.toLocaleString('en-US')}/${total.toLocaleString('en-US')}`}
        />
        <div className="hud__divider" />
        <Clocks updatedAt={updatedAt} nextAt={nextAt} areas={areas} complete={complete} />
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
function Clocks({
  updatedAt,
  nextAt,
  areas,
  complete,
}: {
  updatedAt: number | null;
  nextAt: number | null;
  areas: number;
  complete: boolean;
}) {
  const now = useNow(1000);
  const utc = new Date(now).toISOString().slice(11, 19);
  const next = nextAt ? Math.max(0, Math.round((nextAt - now) / 1000)) : null;
  const age = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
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
      {areas > 0 ? (
        <div className="readout readout--hide-sm" title="250 NM areas loaded in turn to cover the map; the centre refreshes every few seconds">
          <div className="readout__label">Areas</div>
          <div className="readout__value">
            {areas}
            {complete ? '' : '+'}
          </div>
        </div>
      ) : (
        <div className="readout readout--hide-sm">
          <div className="readout__label">Next</div>
          <div className="readout__value">{next == null ? '—' : `${next}s`}</div>
        </div>
      )}
    </>
  );
}
