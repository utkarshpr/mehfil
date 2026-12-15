import React, { useEffect, useMemo, useRef, useState } from 'react';

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Animated number that eases up to its value. */
export function CountUp({ value, duration = 900 }) {
  const target = Number(value);
  const [shown, setShown] = useState(reduced() ? target : 0);
  const from = useRef(0);
  useEffect(() => {
    if (!Number.isFinite(target)) return undefined;
    if (reduced()) { setShown(target); return undefined; }
    const start = performance.now(), begin = from.current; let frame;
    const tick = (now) => { const t = Math.min(1, (now - start) / duration); const eased = 1 - (1 - t) ** 3; setShown(Math.round(begin + (target - begin) * eased)); if (t < 1) frame = requestAnimationFrame(tick); else from.current = target; };
    frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame);
  }, [target, duration]);
  return Number.isFinite(target) ? <>{shown.toLocaleString('en-IN')}</> : <>{value}</>;
}

/** Live countdown to the event date (midnight local time of that day). */
export function Countdown({ date, tone = 'dark' }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const target = date ? new Date(`${date}T00:00:00`).getTime() : NaN;
  if (!Number.isFinite(target)) return null;
  const diff = target - now;
  if (diff <= -86400000) return <div className={`countdown ${tone}`}><span className="cd-done">✦ Celebrated with love</span></div>;
  if (diff <= 0) return <div className={`countdown ${tone}`}><span className="cd-done">✦ It’s today — enjoy every moment</span></div>;
  const d = Math.floor(diff / 86400000), h = Math.floor(diff / 3600000) % 24, m = Math.floor(diff / 60000) % 60, s = Math.floor(diff / 1000) % 60;
  return <div className={`countdown ${tone}`} role="timer" aria-label={`${d} days to go`}>
    {[['days', d], ['hrs', h], ['min', m], ['sec', s]].map(([label, n]) => <div className="cd-cell" key={label}><b>{String(n).padStart(2, '0')}</b><small>{label}</small></div>)}
  </div>;
}

/** Donut showing confirmed / pending / declined share of the guest list. */
export function RsvpRing({ confirmed, pending, declined }) {
  const total = confirmed + pending + declined; const R = 38, C = 2 * Math.PI * R;
  const seg = (n, offset, cls) => total ? <circle className={`ring-seg ${cls}`} cx="50" cy="50" r={R} strokeDasharray={`${(n / total) * C} ${C}`} strokeDashoffset={-offset} /> : null;
  const pct = total ? Math.round((confirmed / total) * 100) : 0;
  return <div className="ringbox"><svg viewBox="0 0 100 100" className="ring" aria-hidden="true"><circle className="ring-bg" cx="50" cy="50" r={R} />
    {seg(confirmed, 0, 'ok')}{seg(pending, (confirmed / (total || 1)) * C, 'wait')}{seg(declined, ((confirmed + pending) / (total || 1)) * C, 'no')}</svg>
    <div className="ring-label"><b><CountUp value={pct} />%</b><small>confirmed</small></div></div>;
}

/** Floating gold sparkles for hero and banner areas (pure CSS animation). */
export function Sparkles({ count = 14 }) {
  const dots = useMemo(() => Array.from({ length: count }, (_, i) => ({ id: i, left: (i * 53 + 11) % 100, top: (i * 37 + 7) % 100, size: 2 + (i % 3), delay: (i % 7) * 0.7, dur: 4 + (i % 5) })), [count]);
  return <div className="sparkles" aria-hidden="true">{dots.map((d) => <i key={d.id} style={{ left: `${d.left}%`, top: `${d.top}%`, width: d.size, height: d.size, animationDelay: `${d.delay}s`, animationDuration: `${d.dur}s` }} />)}</div>;
}

/** Add one schedule item to the guest's calendar (.ics download). */
export function calendarFile(event, item) {
  const parse = (date, time) => {
    if (!date) return null; const m = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec((time || '').trim()); let h = 9, min = 0;
    if (m) { h = Number(m[1]); min = Number(m[2] || 0); if (m[3]) { const pm = m[3].toUpperCase() === 'PM'; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; } }
    return new Date(`${date}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:00`);
  };
  const start = parse(item.date, item.time); if (!start) return;
  const end = new Date(start.getTime() + 2 * 3600000);
  const fmt = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}00`;
  const clean = (t = '') => String(t).replace(/[\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mehfil//EN', 'BEGIN:VEVENT', `UID:${item.id}@mehfil`, `DTSTAMP:${fmt(new Date())}`, `DTSTART:${fmt(start)}`, `DTEND:${fmt(end)}`,
    `SUMMARY:${clean(`${item.title} · ${event.name}`)}`, `LOCATION:${clean([item.venue, event.location].filter(Boolean).join(', '))}`, `DESCRIPTION:${clean([item.description, item.dressCode && `Dress code: ${item.dressCode}`].filter(Boolean).join('\n'))}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${item.title.replace(/[^\w]+/g, '-')}.ics` }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** ⌘K / Ctrl+K quick switcher for events, sections and guests. */
export function CommandPalette({ open, onClose, events, activeEvent, onGo }) {
  const [q, setQ] = useState(''); const [cursor, setCursor] = useState(0); const input = useRef(null);
  const sections = ['Overview', 'Guest list', 'Travel plans', 'Schedule', 'Live updates', 'Tasks', 'Vendors & budget', 'Guest page', 'Event settings'];
  const items = useMemo(() => {
    const list = [{ label: 'All celebrations', hint: 'Home', go: () => onGo(null) }];
    events.forEach((e) => list.push({ label: e.name, hint: 'Open event', go: () => onGo(e.id, 'Overview') }));
    if (activeEvent) {
      sections.forEach((s) => list.push({ label: s, hint: activeEvent.name, go: () => onGo(activeEvent.id, s) }));
      (activeEvent.guests || []).forEach((g) => list.push({ label: g.name, hint: `Guest · ${g.status}`, go: () => onGo(activeEvent.id, 'Guest list', g.name) }));
    }
    return list;
  }, [events, activeEvent]);
  const shown = items.filter((i) => `${i.label} ${i.hint}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
  useEffect(() => { if (open) { setQ(''); setCursor(0); setTimeout(() => input.current?.focus(), 30); } }, [open]);
  useEffect(() => setCursor(0), [q]);
  if (!open) return null;
  const run = (item) => { if (item) { item.go(); onClose(); } };
  return <div className="modalbg open palette-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="palette" role="dialog" aria-modal="true" aria-label="Quick search">
    <input ref={input} className="palette-input" placeholder="Jump to an event, section or guest…" value={q} onChange={(e) => setQ(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, shown.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); } else if (e.key === 'Enter') run(shown[cursor]); }} />
    <div className="palette-list">{shown.map((item, i) => <button key={`${item.label}-${i}`} className={`palette-item ${i === cursor ? 'on' : ''}`} onMouseEnter={() => setCursor(i)} onClick={() => run(item)}><span>{item.label}</span><small>{item.hint}</small></button>)}{!shown.length && <p className="muted small palette-empty">Nothing matches “{q}”.</p>}</div>
    <div className="palette-foot"><span>↑↓ navigate</span><span>↵ open</span><span>esc close</span></div></div></div>;
}

/** PWA: captures the install prompt so the header can offer "Install". */
export function useInstallPrompt() {
  const [promptEvent, setPromptEvent] = useState(null);
  const [installed, setInstalled] = useState(() => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true);
  useEffect(() => {
    const before = (e) => { e.preventDefault(); setPromptEvent(e); }; const done = () => { setInstalled(true); setPromptEvent(null); };
    window.addEventListener('beforeinstallprompt', before); window.addEventListener('appinstalled', done);
    return () => { window.removeEventListener('beforeinstallprompt', before); window.removeEventListener('appinstalled', done); };
  }, []);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !installed;
  return { canInstall: Boolean(promptEvent) && !installed, ios, install: async () => { if (!promptEvent) return; promptEvent.prompt(); await promptEvent.userChoice; setPromptEvent(null); } };
}

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => { const on = () => setOnline(true), off = () => setOnline(false); window.addEventListener('online', on); window.addEventListener('offline', off); return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); }; }, []);
  return online;
}

export function registerServiceWorker() {
  if ('serviceWorker' in navigator && import.meta.env.PROD) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

/** Light/dark theme: follows the system until the user picks one, then remembers it. */
export function useTheme() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const follow = (e) => { try { if (localStorage.getItem('mehfil-theme')) return; } catch { /* storage unavailable */ } apply(e.matches ? 'dark' : 'light'); };
    const apply = (t) => { document.documentElement.dataset.theme = t; setTheme(t); };
    mq.addEventListener?.('change', follow); return () => mq.removeEventListener?.('change', follow);
  }, []);
  const toggle = () => { const next = theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = next; setTheme(next); try { localStorage.setItem('mehfil-theme', next); } catch { /* storage unavailable */ } };
  return [theme, toggle];
}
