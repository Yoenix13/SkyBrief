import { useState } from 'react';
import 'flag-icons/css/flag-icons.min.css';

/** Country flag image (flag-icons, bundled: no emoji, so it shows on Windows too). */
export function Flag({ cc, title, className = '' }: { cc: string | null | undefined; title?: string; className?: string }) {
  if (!cc || !/^[A-Za-z]{2}$/.test(cc)) return null;
  return <span className={`fi fi-${cc.toLowerCase()} flag ${className}`} title={title ?? cc.toUpperCase()} role="img" aria-label={title ?? cc} />;
}

/**
 * Airline tail-style logo from its IATA code; falls back to a tile with the ICAO code when
 * there is no logo.
 */
export function AirlineLogo({ iata, icao, name, size = 40 }: { iata?: string; icao: string; name?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  if (!iata || failed)
    return (
      <span className="logo logo--text" style={{ ...style, fontSize: size * 0.3 }} title={name} aria-hidden>
        {icao}
      </span>
    );
  return (
    <img
      className="logo"
      style={style}
      src={`https://images.kiwi.com/airlines/64/${iata}.png`}
      alt={name ? `${name} logo` : ''}
      title={name}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
