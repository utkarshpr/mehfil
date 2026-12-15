import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';

// ---- tracks how many network requests are in flight, so one thin bar can show "working…" everywhere ----
let inflight = 0; const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());
export const trackStart = () => { inflight += 1; emit(); };
export const trackEnd = () => { inflight = Math.max(0, inflight - 1); emit(); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export const Spinner = ({ size = 16, label }) => <span className="spinner" role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'} style={{ '--size': `${size}px` }} />;

/** Thin gold bar at the top of the screen while anything is loading (waits 150 ms so quick requests don't flicker). */
export function TopProgress() {
  const count = useSyncExternalStore(subscribe, () => inflight);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!count) { setShow(false); return undefined; }
    const timer = setTimeout(() => setShow(true), 150); return () => clearTimeout(timer);
  }, [count]);
  return <div className={`top-progress ${show ? 'on' : ''}`} role="progressbar" aria-hidden={!show} aria-label="Loading"><i /></div>;
}

/** A button that shows a spinner and ignores repeat taps while its async onClick is running. */
export function Btn({ onClick, children, className = 'btn', busyText, onError, disabled, ...rest }) {
  const [busy, setBusy] = useState(false); const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const click = async (event) => {
    if (busy) return; setBusy(true);
    try { await onClick?.(event); } catch (error) { (onError || console.error)(error.message || error); } finally { if (alive.current) setBusy(false); }
  };
  return <button {...rest} className={`${className} ${busy ? 'is-busy' : ''}`} onClick={click} disabled={disabled || busy} aria-busy={busy}>{busy && <Spinner size={14} />}{busy && busyText ? busyText : children}</button>;
}

/** Placeholder cards shown while the workspace or guest page first loads. */
export function LoadingScreen({ title = 'Opening your celebration space…' }) {
  return <div className="screen app-enter loading-screen"><div className="eyebrow">Mehfil</div><h1><Spinner size={22} /> {title}</h1>
    <div className="skeleton-stack" aria-hidden="true"><div className="skeleton sk-hero" /><div className="skeleton-row"><div className="skeleton sk-card" /><div className="skeleton sk-card" /></div><div className="skeleton sk-line" /><div className="skeleton sk-line short" /></div></div>;
}
