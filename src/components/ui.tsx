import { useEffect, type ReactNode } from 'react';
import { Icon } from './icons';

/** Shared building blocks for the side panels (aircraft, airport, location). */

export function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Don't steal Escape from a focused text field (e.g. the search box).
      if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

export function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button className="icon-btn" onClick={onClose} aria-label="Close details (Esc)">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
        <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
  );
}

export function Instrument({ label, value, sub }: { label: string; value: ReactNode; sub: ReactNode }) {
  return (
    <div className="instrument">
      <div className="instrument__label">{label}</div>
      <div className="instrument__value">{value}</div>
      <div className="instrument__sub">{sub}</div>
    </div>
  );
}

/** A titled group of rows; hidden entirely when none of its rows has a value. */
export function Section({ title, icon, children }: { title: string; icon?: string; children: ReactNode }) {
  const list = (Array.isArray(children) ? children.flat() : [children]) as ReactNode[];
  const rows = list.filter((c) => {
    if (c == null || c === false) return false;
    const props = (c as { props?: { v?: unknown } })?.props;
    if (!props || !('v' in props)) return true; // not a Fact: always shown
    const v = props.v;
    return v !== null && v !== undefined && v !== '' && v !== '—';
  });
  if (rows.length === 0) return null;
  return (
    <section className="section">
      <SectionTitle icon={icon}>{title}</SectionTitle>
      <dl className="facts">{rows}</dl>
    </section>
  );
}

export function Fact({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="fact">
      <dt>{k}</dt>
      <dd className="mono">{v}</dd>
    </div>
  );
}

/** Small status/loading line used inside panels. */
export function Note({ children }: { children: ReactNode }) {
  return <div className="route route--muted">{children}</div>;
}

export function SectionTitle({ icon, children }: { icon?: string; children: ReactNode }) {
  return (
    <h3 className="section__title">
      {icon && <Icon name={icon} size={13} />}
      {children}
    </h3>
  );
}
