import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import './luxe.css';
import './refine.css';
import { saveFile } from './native.js';
import { parseQr, needsAttention, nextFunction } from '../lib/logic.mjs';
import { haptic } from './haptics.js';
import { Spinner, TopProgress, Btn, LoadingScreen, trackStart, trackEnd } from './busy.jsx';
import { GuestNotify, TeamNotify, playChime } from './notify.jsx';
import { CountUp, Countdown, RsvpRing, Sparkles, calendarFile, CommandPalette, useInstallPrompt, useOnline, useTheme, registerServiceWorker } from './luxe.jsx';

registerServiceWorker();

const guestToken = window.location.pathname.match(/^\/e\/([a-zA-Z0-9_-]+)$/)?.[1] || null;
const esc = (value = '') => String(value ?? '');
const formatDate = (value) => {
  if (!value) return 'Date to be decided';
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const safeUrl = (value = '') => {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; }
  catch { return ''; }
};
// A guest's personal invitation code comes from their link (?g=…) and is remembered on this device.
const guestCodeKey = guestToken ? `mehfil-code-${guestToken}` : '';
const readGuestCode = () => {
  const fromUrl = guestToken ? new URLSearchParams(window.location.search).get('g') : '';
  if (fromUrl) { try { window.localStorage.setItem(guestCodeKey, fromUrl); } catch { /* storage unavailable */ } return fromUrl; }
  try { return guestToken ? window.localStorage.getItem(guestCodeKey) || '' : ''; } catch { return ''; }
};
let guestCode = readGuestCode();
const saveGuestCode = (code) => { guestCode = code || ''; try { if (code) window.localStorage.setItem(guestCodeKey, code); else window.localStorage.removeItem(guestCodeKey); } catch { /* storage unavailable */ } };
const readCache = (key) => { try { return JSON.parse(window.localStorage.getItem(key)); } catch { return null; } };
const writeCache = (key, value) => { try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or unavailable */ } };
const request = async (url, options = {}) => {
  trackStart(); let response; let result;
  try { response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } }); result = await response.json().catch(() => ({})); }
  catch { throw Object.assign(new Error('You seem to be offline, or the server can’t be reached. Check your connection and try again.'), { status: 0, network: true }); }
  finally { trackEnd(); }
  if (!response.ok) throw Object.assign(new Error(result.error || (response.status === 404 ? 'Not found.' : 'Something went wrong.')), { status: response.status });
  return result;
};
const send = (url, body) => request(url, { method: 'POST', body: JSON.stringify(body) });
const update = (url, body) => request(url, { method: 'PATCH', body: JSON.stringify(body) });
const erase = (url) => request(url, { method: 'DELETE' });
const formObject = (form) => Object.fromEntries(new FormData(form).entries());
const initials = (name = '') => name.split(/\s+/).map((part) => part.match(/[\p{L}\p{N}]/u)?.[0]).filter(Boolean).slice(0, 2).join('');
const sortSchedule = (a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '');

function App() {
  const [mode, setMode] = useState('loading');
  const [admin, setAdmin] = useState(null);
  const [events, setEvents] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [section, setSection] = useState('Overview');
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState('');
  const [guestEvent, setGuestEvent] = useState(null);
  const [shareOrigin, setShareOrigin] = useState(window.location.origin);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const lastUpdateId = useRef(null);
  const [loadError, setLoadError] = useState(null);
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  useEffect(() => {
    const onKey = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen((o) => !o); } };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activeEvent = events.find((event) => event.id === activeId) || null;
  const [toastRetry, setToastRetry] = useState(null); const [guestMe, setGuestMe] = useState(null); const toastTimer = useRef(0);
  const showToast = useCallback((message, retry, ms) => {
    setToast(message); setToastRetry(retry ? () => retry : null); window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => { setToast(''); setToastRetry(null); }, ms);
  }, []);
  const notify = useCallback((message) => showToast(message, null, 2600), [showToast]);
  // Failures stay on screen longer and offer Retry when the action can safely be repeated.
  const fail = useCallback((message, retry) => showToast(message || 'Something went wrong. Please try again.', retry, retry ? 12000 : 6000), [showToast]);
  useEffect(() => {
    const onRejection = (event) => { event.preventDefault(); const reason = event.reason; if (reason?.name === 'AbortError') return; fail(reason?.message || 'Something went wrong. Please try again.'); };
    window.addEventListener('unhandledrejection', onRejection); return () => window.removeEventListener('unhandledrejection', onRejection);
  }, [fail]);
  const identify = useCallback(async () => {
    if (!guestToken || !guestCode) return null;
    try { const result = await send(`/api/public/${guestToken}/identify`, { code: guestCode }); if (result.found) setGuestMe(result); else { saveGuestCode(''); setGuestMe(null); } return result; } catch { return null; }
  }, []);
  useEffect(() => { if (mode === 'guest') identify(); }, [mode, identify]);
  const refreshEvents = useCallback(async () => {
    const data = await request('/api/events');
    setEvents(data.events);
    return data.events;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const config = await request('/api/config');
        if (!cancelled) setShareOrigin(import.meta.env.DEV ? window.location.origin : (config.shareOrigin || window.location.origin));
        if (guestToken) {
          const saved = readCache(`mehfil-page-${guestToken}`);
          if (saved && !cancelled) { setGuestEvent(saved); setMode('guest'); }
          let data;
          try { data = await request(`/api/public/${guestToken}`); }
          catch (error) { if (saved && error.status !== 404) return; throw error; }
          writeCache(`mehfil-page-${guestToken}`, data);
          if (!cancelled) { setGuestEvent(data); setMode('guest'); }
          return;
        }
        const setup = await request('/api/setup');
        try {
          const me = await request('/api/me');
          const data = await request('/api/events');
          if (!cancelled) { setAdmin(me.admin); setEvents(data.events); setMode('admin'); }
        } catch {
          if (!cancelled) setMode(setup.needsSetup ? 'setup' : 'login');
        }
      } catch (error) {
        if (!cancelled) { setLoadError({ message: error.message, status: error.status }); setMode('offline'); }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (mode !== 'guest' || !guestToken) return undefined;
    const timer = window.setInterval(async () => {
      try { setGuestEvent(await request(`/api/public/${guestToken}`)); } catch { /* Keep the last successful guest view visible. */ }
    }, 20000);
    return () => window.clearInterval(timer);
  }, [mode]);

  useEffect(() => {
    if (mode !== 'admin' || !activeId || modal) return undefined;
    const timer = window.setInterval(async () => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      try { await refreshEvents(); } catch { /* Preserve current view during a brief connection drop. */ }
    }, 20000);
    return () => window.clearInterval(timer);
  }, [mode, activeId, modal, refreshEvents]);

  // Guest page: chime + banner when a new live update appears (via polling or a push that reached the open page).
  useEffect(() => {
    if (mode !== 'guest' || !guestEvent) return;
    const latest = guestEvent.updates?.at(-1);
    if (lastUpdateId.current !== null && latest && latest.id !== lastUpdateId.current) { playChime(); notify(`New update: ${latest.title}`); }
    lastUpdateId.current = latest?.id || '';
  }, [guestEvent, mode, notify]);
  // A push arrived while the app is open: refresh straight away (the service worker also shows a silent notification).
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onMessage = async (messageEvent) => {
      if (messageEvent.data?.type !== 'mehfil-push') return;
      if (mode === 'guest' && guestToken) { try { setGuestEvent(await request(`/api/public/${guestToken}`)); await identify(); } catch { /* keep current view */ } }
      else if (mode === 'admin') { playChime(); try { await refreshEvents(); } catch { /* keep current view */ } notify(messageEvent.data.body || 'New activity'); }
    };
    navigator.serviceWorker.addEventListener('message', onMessage); return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [mode, refreshEvents, notify, identify]);

  const enterAdmin = async (account) => {
    setAdmin(account);
    setEvents(await refreshEvents());
    setMode('admin');
  };
  const handleAuth = async (event) => {
    event.preventDefault();
    const values = formObject(event.currentTarget);
    setAuthError(''); setAuthBusy(true);
    try {
      const result = await send(mode === 'setup' ? '/api/setup' : '/api/login', values);
      await enterAdmin(result.admin);
    } catch (error) { setAuthError(error.message || 'Something went wrong. Please try again.'); }
    finally { setAuthBusy(false); }
  };
  const signOut = async () => {
    try { await send('/api/logout', {}); } catch { /* sign out locally anyway */ }
    setAdmin(null); setActiveId(null); setMode('login');
  };

  const createEvent = async (form) => {
    const result = await send('/api/events', form);
    await refreshEvents(); setActiveId(result.event.id); setSection('Overview'); setModal(null);
    notify('Your celebration is ready to plan ✨');
  };
  const submitRsvp = async (values, attending) => {
    const result = await send(`/api/public/${guestEvent.shareToken}/rsvp`, { ...values, code: guestCode, name: guestMe?.name || values.name, attending, guestCount: Number(values.guestCount || 1) });
    if (result.code) saveGuestCode(result.code); // a brand-new guest gets their own personal link
    setGuestEvent(await request(`/api/public/${guestEvent.shareToken}`)); await identify(); setModal(null); notify(attending ? 'RSVP received — see you there!' : 'Your reply has been sent');
  };
  const loadDemo = async () => {
    try {
      const result = await send('/api/demo', {}); await refreshEvents(); setActiveId(result.event.id); setSection('Overview');
      notify('Wedding demo added · engagement, haldi, sangeet, and ceremony included');
    } catch (error) { notify(error.message); }
  };
  const openEvent = (id) => { setActiveId(id); setSection('Overview'); };
  const goHome = () => { setActiveId(null); setSection('Overview'); };
  const reloadActive = async () => { await refreshEvents(); };
  const openShare = async () => {
    if (!activeEvent) return;
    const link = `${shareOrigin}/e/${activeEvent.shareToken}`;
    try { await navigator.clipboard.writeText(link); notify('Guest page link copied'); }
    catch { window.prompt('Copy your guest page link:', link); }
  };

  if (mode === 'loading') return <><TopProgress /><LoadingScreen title={guestToken ? 'Opening your invitation…' : 'Opening your celebration space…'} /></>;
  if (mode === 'offline') {
    const invalidLink = guestToken && loadError?.status === 404;
    return <><Header /><div className="screen app-enter"><div className="eyebrow">{guestToken ? 'Guest page' : 'Your celebration space'}</div>
      <h1>{invalidLink ? 'This invitation link isn’t valid' : 'We couldn’t open this page'}</h1>
      <p className="muted">{invalidLink ? 'The link may be incomplete, or the host may have removed the event. Please ask your host to send the link again.' : (loadError?.message && loadError.message !== 'Failed to fetch' ? loadError.message : 'Please check your internet connection and try again.')}</p>
      {!invalidLink && <button className="btn primary" onClick={() => window.location.reload()}>Try again</button>}</div></>;
  }
  if (mode === 'setup' || mode === 'login') return <><Header /><AuthScreen setup={mode === 'setup'} onSubmit={handleAuth} error={authError} busy={authBusy} /><Toast message={toast} retry={toastRetry} onDismiss={() => { setToast(''); setToastRetry(null); }} /></>;
  if (mode === 'guest' && guestEvent) return <><Header /><GuestPage event={guestEvent} me={guestMe} refreshMe={identify} onRsvp={(attending) => setModal({ kind: 'rsvp', attending })} />{modal && <Modal kind={modal.kind} attending={modal.attending} event={guestEvent} me={guestMe} onClose={() => setModal(null)} onError={fail} onSubmit={(values) => submitRsvp(values, modal.attending)} />}<Toast message={toast} retry={toastRetry} onDismiss={() => { setToast(''); setToastRetry(null); }} /></>;

  return <>
    <Header admin={admin} onSignOut={signOut} onHome={goHome} onEvents={goHome} onSearch={() => setPaletteOpen(true)} active={activeId ? 'events' : 'home'} />
    {deleteOpen && <DeleteWorkspaceModal onClose={() => setDeleteOpen(false)} onDone={() => { setDeleteOpen(false); setAdmin(null); setEvents([]); setActiveId(null); setAuthError(''); setMode('setup'); notify('Workspace deleted'); }} />}
    <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} events={events} activeEvent={activeEvent} onGo={(eventId, nextSection) => { setActiveId(eventId); setSection(nextSection || 'Overview'); }} />
    {activeEvent ? <EventDetail
      key={activeEvent.id}
      event={activeEvent}
      shareOrigin={shareOrigin}
      section={section}
      setSection={setSection}
      onBack={goHome}
      onAddGuest={() => setModal({ kind: 'guest' })}
      onEditGuest={(guest) => setModal({ kind: 'guest', item: guest })}
      onAddSchedule={() => setModal({ kind: 'schedule' })}
      onEditSchedule={(item) => setModal({ kind: 'schedule', item })}
      onAddUpdate={() => setModal({ kind: 'update' })}
      onAddTask={() => setModal({ kind: 'task' })}
      onEditTask={(item) => setModal({ kind: 'task', item })}
      onAddVendor={() => setModal({ kind: 'vendor' })}
      onEditVendor={(item) => setModal({ kind: 'vendor', item })}
      onAddExpense={() => setModal({ kind: 'expense' })}
      onEditExpense={(item) => setModal({ kind: 'expense', item })}
      onShare={openShare}
      onNotify={notify}
      onFail={fail}
      onLocal={(collection, itemId, change) => setEvents((list) => list.map((ev) => ev.id !== activeEvent.id ? ev : { ...ev, [collection]: change ? ev[collection].map((item) => item.id === itemId ? { ...item, ...change } : item) : ev[collection].filter((item) => item.id !== itemId) }))}
      onRefresh={reloadActive}
      onDeleteEvent={async () => { if (!window.confirm(`Permanently delete “${activeEvent.name}” and all its event data?`)) return; try { await erase(`/api/events/${activeEvent.id}`); await refreshEvents(); goHome(); } catch (error) { fail(error.message); } }}
    /> : <Home onNotify={notify} admin={admin} onDeleteWorkspace={() => setDeleteOpen(true)} events={events} onCreate={() => setModal({ kind: 'event' })} onDemo={() => loadDemo().catch((error) => notify(error.message))} onOpen={openEvent} />}
    {modal && <Modal
      kind={modal.kind}
      item={modal.item}
      attending={modal.attending}
      event={activeEvent || guestEvent}
      onClose={() => setModal(null)}
      onError={fail}
      onSubmit={async (values) => {
        if (modal.kind === 'event') return createEvent(values);
        if (modal.kind === 'guest') {
          const path = `/api/events/${activeEvent.id}/guests${modal.item ? `/${modal.item.id}` : ''}`;
          values.travel = Object.fromEntries(['arrivalDate', 'arrivalTime', 'arrivalMode', 'arrivalPlace', 'serviceNumber', 'returnDate', 'returnTime', 'returnMode', 'returnPlace'].map((key) => [key, values[key] || '']));
          for (const key of Object.keys(values.travel)) delete values[key];
          if (modal.item) await update(path, { ...values, plusOnes: Number(values.plusOnes || 0) });
          else await send(path, { ...values, plusOnes: Number(values.plusOnes || 0) });
          await reloadActive(); setModal(null); notify(modal.item ? 'Guest details saved' : 'Guest added'); return;
        }
        if (modal.kind === 'schedule') {
          const path = `/api/events/${activeEvent.id}/schedule${modal.item ? `/${modal.item.id}` : ''}`;
          if (modal.item) await update(path, values); else await send(path, values);
          await reloadActive(); setModal(null); notify('Itinerary saved'); return;
        }
        if (modal.kind === 'update') {
          const posted = await send(`/api/events/${activeEvent.id}/updates`, { ...values, notify: values.notify === 'on', createdAt: new Date().toISOString() });
          await reloadActive(); setModal(null); notify(posted.notified ? `Update posted · ${posted.notified} guest${posted.notified === 1 ? '' : 's'} notified` : 'Update posted for guests'); return;
        }
        if (modal.kind === 'task' || modal.kind === 'vendor' || modal.kind === 'expense') {
          const collection = { task: 'tasks', vendor: 'vendors', expense: 'expenses' }[modal.kind];
          const path = `/api/events/${activeEvent.id}/${collection}${modal.item ? `/${modal.item.id}` : ''}`;
          if (modal.kind === 'expense') values.amount = Number(values.amount || 0);
          if (modal.kind === 'vendor') { values.quoted = Number(values.quoted || 0); values.paid = Number(values.paid || 0); }
          if (modal.item) await update(path, values); else await send(path, values);
          await reloadActive(); setModal(null); notify(`${modal.kind[0].toUpperCase()}${modal.kind.slice(1)} saved`); return;
        }
        if (modal.kind === 'rsvp') {
          await submitRsvp(values, modal.attending);
        }
      }}
    />}
    <Toast message={toast} retry={toastRetry} onDismiss={() => { setToast(''); setToastRetry(null); }} />
  </>;
}

function Header({ admin, onSignOut, onHome, onEvents, onSearch, active }) {
  const { canInstall, ios, install } = useInstallPrompt();
  const online = useOnline();
  const [theme, toggleTheme] = useTheme();
  return <><TopProgress /><header className="topbar"><div className="brand"><div className="brandmark">✦</div><div className="brandname">mehfil<i>.</i></div></div>
    {admin && <nav className="topnav"><button className={active === 'home' ? 'active' : ''} onClick={onHome}>Overview</button><button className={active === 'events' ? 'active' : ''} onClick={onEvents}>My events</button></nav>}
    <div className="header-right">
      {admin && onSearch && <button className="btn ghost kbd-btn" onClick={onSearch} aria-label="Quick search">⌕ <kbd>⌘K</kbd></button>}
      <button className="btn ghost theme-btn" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} title={theme === 'dark' ? 'Light mode' : 'Dark mode'}>{theme === 'dark' ? '☀' : '☾'}</button>
      {canInstall && <button className="btn ghost" onClick={install}>⤓ Install</button>}
      {ios && !admin && <span className="ios-hint">Share ⎋ → Add to Home Screen</span>}
      {admin && <><span className="user-chip">{admin.name || admin.email}</span><Btn className="btn outline" onClick={onSignOut} busyText="Signing out…">Sign out</Btn></>}</div>
  </header>{!online && <div className="offline-bar" role="status">You’re offline — changes will work again when you reconnect.</div>}</>;
}

function AuthScreen({ setup, onSubmit, error, busy }) {
  return <section className="screen app-enter"><div className="eyebrow">Your celebration space</div><h1>{setup ? 'Set up your Mehfil workspace' : 'Welcome back'}</h1><p className="muted small">{setup ? 'Create your private admin account. Your data stays on this server.' : 'Sign in to manage events and guests.'}</p>
    <form onSubmit={onSubmit}>{setup && <Field label="Your name" name="name" placeholder="Name" required />}{<Field label="Email address" name="email" type="email" placeholder="you@example.com" required />}<Field label="Password" name="password" type="password" placeholder={setup ? 'At least 10 characters' : 'Your password'} required minLength={setup ? 10 : undefined} />{error && <div className="form-error" role="alert">{error}</div>}<button className="btn primary" style={{ width: '100%', marginTop: 8 }} disabled={busy}>{busy ? 'Please wait…' : setup ? 'Create workspace' : 'Sign in'}</button></form>
  </section>;
}

function AccountPanel({ email, onDone }) {
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const submit = async (formEvent) => {
    formEvent.preventDefault(); setError('');
    const form = formEvent.currentTarget; const { newPassword, confirmPassword } = formObject(form);
    if (newPassword !== confirmPassword) { setError('The two passwords don’t match.'); return; }
    setSaving(true);
    try { await send('/api/password', { newPassword }); form.reset(); onDone('Password updated'); }
    catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  };
  return <div><h3>Your password</h3><p className="muted small">{email ? `Signed in as ${email}. ` : ''}Set a new one; you don’t need the old one.</p>
    <form onSubmit={submit}><Field label="New password" name="newPassword" type="password" minLength={10} placeholder="At least 10 characters" required /><Field label="Repeat new password" name="confirmPassword" type="password" minLength={10} required />
      <button className="btn outline" disabled={saving}>{saving ? 'Saving…' : 'Change password'}</button>{error && <div className="form-error" role="alert">{error}</div>}</form></div>;
}

function Home({ onNotify, admin, onDeleteWorkspace, events, onCreate, onDemo, onOpen }) {
  const guestTotal = events.reduce((sum, event) => sum + (event.guests?.length || 0), 0);
  const confirmed = events.reduce((sum, event) => sum + (event.guests || []).filter((guest) => guest.status === 'Confirmed').length, 0);
  return <section className="wrap app-enter"><div className="head"><div><div className="eyebrow">Your celebration space</div><h1>Every moment, beautifully managed.</h1><p>A little less to worry about. A lot more to celebrate.</p></div><div className="home-actions"><Btn className="btn outline" onClick={onDemo} busyText="Adding demo…">✦ &nbsp;Wedding demo</Btn><button className="btn primary" onClick={onCreate}>＋ &nbsp;Create an event</button></div></div>
    <div className="cards"><Stat label="Celebrations" value={events.length} note="in your workspace" icon="✿" /><Stat label="Guest invitations" value={guestTotal} note="across all events" icon="♧" /><Stat label="Confirmed RSVPs" value={confirmed} note="for upcoming celebrations" icon="♡" /><Stat label="Workspace" value="Ready to plan" note="your people, your moments" icon="⌂" compact /></div>
    <div className="sectionhead"><h2>Your celebrations</h2><span className="muted small">{events.length} events</span></div>
    {events.length ? <div className="eventgrid">{events.map((event, index) => <EventCard key={event.id} event={event} index={index} onClick={() => onOpen(event.id)} />)}</div> : <div className="panel empty-state"><h2>Your first celebration starts here</h2><p className="muted">Create an event, add your guests, and make a little magic.</p><button className="btn primary" onClick={onCreate}>Create your first event</button></div>}
    <div className="sectionhead"><h2>Getting started</h2></div><div className="activitybox"><Activity title="Make your event yours" description="Add the schedule, venue details, and a personal welcome message." /><Activity title="Bring your people together" description="Add guests, track replies, and share their private event guide." gold /></div>
  <TeamNotify />
  <div className="panel"><AccountPanel email={admin?.email} onDone={onNotify} /></div>
  {admin?.role === 'owner' && <div className="danger-zone"><div><h3>Delete workspace</h3><p className="muted small">Permanently removes every event, guest, schedule, task, vendor and expense, and removes all team access — including yours. This cannot be undone.</p></div><button className="btn danger" onClick={onDeleteWorkspace}>Delete workspace…</button></div>}
  </section>;
}
function Stat({ label, value, note, icon, compact }) { return <div className="stat"><div className="statlabel"><span>{label}</span><span>{icon}</span></div><div className={`statnum ${compact ? 'compact-value' : ''}`}>{typeof value === 'number' ? <CountUp value={value} /> : value}</div><div className="statnote">{note}</div></div>; }
function EventCard({ event, index, onClick }) {
  const guests = event.guests || [];
  const count = guests.length;
  const confirmed = guests.filter((guest) => guest.status === 'Confirmed').length;
  return <article className="eventcard" style={{ '--i': index }} onClick={onClick} tabIndex="0" onKeyDown={(eventKey) => eventKey.key === 'Enter' && onClick()}>
    <div className={`eventart art-${['peach', 'sage', 'blue', 'plum'][index % 4]}`}><span className="eventtype">{event.demo ? 'WEDDING DEMO' : (event.type || 'CELEBRATION')}</span><span className="artletter">{initials(event.hostNames || event.name).split('').join(' · ')}</span></div>
    <div className="eventbody"><h3>{event.name}</h3><p>◷ &nbsp;{formatDate(event.date)} &nbsp; · &nbsp; {event.location || 'Location to be decided'}</p><div className="eventfoot"><span><strong>{confirmed}</strong> / {count} guests confirmed</span><span>{count ? Math.round(confirmed / count * 100) : 0}%</span></div><div className="progress"><i style={{ width: `${count ? confirmed / count * 100 : 0}%` }} /></div></div>
  </article>;
}
function Activity({ title, description, gold }) { return <div className="activity"><i className="activitydot" style={gold ? { background: '#d1ab6b' } : undefined} /><div><b>{title}</b><small>{description}</small></div></div>; }

/** Wraps an async action so a failure shows a clear message with Retry instead of failing silently. */
const makeGuard = (onFail) => (fn) => { const run = async (...args) => { try { return await fn(...args); } catch (error) { onFail(error.message, () => run(...args)); } }; return run; };
function EventDetail(props) {
  const { event, shareOrigin, section, setSection, onBack, onAddGuest, onEditGuest, onAddSchedule, onEditSchedule, onAddUpdate, onAddTask, onEditTask, onAddVendor, onEditVendor, onAddExpense, onEditExpense, onShare, onNotify, onFail, onRefresh, onLocal, onDeleteEvent } = props;
  const guard = makeGuard(onFail);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [functionId, setFunctionId] = useState('');
  const guests = event.guests || [];
  const activeFunction = (event.schedule || []).find((fn) => fn.id === functionId);
  const filtered = guests.filter((guest) => (!status || guest.status === status) && (!activeFunction || isInvited(activeFunction, guest)) && `${guest.name} ${guest.group} ${guest.contact}`.toLowerCase().includes(query.toLowerCase()));

  const addChecklist = guard(async () => { const result = await send(`/api/events/${event.id}/checklist`, {}); await onRefresh(); onNotify(result.added ? `${result.added} planning tasks added, dated back from your event` : 'Your checklist is already up to date'); });
  // Show the change at once, then save; if saving fails, reload the truth and offer Retry.
  const instant = async (collection, id, change, save) => {
    haptic(); onLocal(collection, id, change);
    try { await save(); } catch (error) { await onRefresh().catch(() => {}); throw error; }
    onRefresh().catch(() => {});
  };
  const checkIn = guard(async (guest) => { await instant('guests', guest.id, { checkedIn: !guest.checkedIn }, () => update(`/api/events/${event.id}/guests/${guest.id}`, { checkedIn: !guest.checkedIn })); });
  const statusUpdate = guard(async (guest, nextStatus) => { await instant('guests', guest.id, { status: nextStatus }, () => update(`/api/events/${event.id}/guests/${guest.id}`, { status: nextStatus })); });
  const deleteGuest = guard(async (guest) => { if (!window.confirm(`Remove ${guest.name} from this guest list?`)) return; await instant('guests', guest.id, null, () => erase(`/api/events/${event.id}/guests/${guest.id}`)); });
  const deleteSchedule = guard(async (item) => { if (!window.confirm(`Delete “${item.title}” from the itinerary?`)) return; await erase(`/api/events/${event.id}/schedule/${item.id}`); await onRefresh(); });
  const deleteUpdate = guard(async (item) => { if (!window.confirm('Remove this announcement from the guest page?')) return; await erase(`/api/events/${event.id}/updates/${item.id}`); await onRefresh(); });
  const deletePlanItem = guard(async (collection, item) => { if (!window.confirm(`Delete “${item.title || item.name}”?`)) return; await instant(collection, item.id, null, () => erase(`/api/events/${event.id}/${collection}/${item.id}`)); });
  const toggleTask = guard(async (task) => { const status = task.status === 'Done' ? 'To do' : 'Done'; await instant('tasks', task.id, { status }, () => update(`/api/events/${event.id}/tasks/${task.id}`, { status })); });
  const saveBudget = guard(async (formEvent) => { formEvent.preventDefault(); const values = formObject(formEvent.currentTarget); await update(`/api/events/${event.id}`, { budget: Number(values.budget || 0) }); await onRefresh(); onNotify('Budget target saved'); });
  const saveSettings = guard(async (formEvent) => {
    formEvent.preventDefault(); const values = formObject(formEvent.currentTarget);
    values.settings = { ...event.settings, allowSelfRsvp: formEvent.currentTarget.elements.allowSelfRsvp.checked, allowPhotos: formEvent.currentTarget.elements.allowPhotos.checked, rsvpDeadline: /^\d{4}-\d{2}-\d{2}$/.test(formEvent.currentTarget.elements.rsvpDeadline.value) ? formEvent.currentTarget.elements.rsvpDeadline.value : '' };
    await update(`/api/events/${event.id}`, values); await onRefresh(); onNotify('Event details saved');
  });

  const tabs = ['Overview', 'Guest list', 'Travel plans', 'Schedule', 'Live updates', 'Tasks', 'Vendors & budget', 'Guest page', 'Event settings'];
  return <section className="detail-layout app-enter"><aside className="sidebar"><div className="eyebrow">Workspace</div><button className="event-select" onClick={onBack}>{event.name}　⌄</button><div className="sidemenus"><div className="sidecaption">Plan your event</div>{tabs.slice(0, 8).map((item, index) => <button className={`sidebtn ${section === item ? 'active' : ''}`} key={item} onClick={() => setSection(item)}><span>{['⌂', '♧', '⌖', '◷', '◉', '✓', '₹', '↗'][index]}</span>{item}</button>)}<div className="sidecaption">More</div><button className={`sidebtn ${section === 'Event settings' ? 'active' : ''}`} onClick={() => setSection('Event settings')}><span>⚙</span>Event settings</button></div></aside>
    <div className="detail-main"><div className="head"><div><div className="eyebrow">Event workspace</div><h1>{event.name}</h1></div><div className="detail-actions"><button className="btn outline" onClick={onShare}>↗ Share guest page</button><button className="btn primary" onClick={onAddGuest}>＋ Add guest</button></div></div>
      {section === 'Overview' && <Overview event={event} onAddGuest={onAddGuest} setSection={setSection} />}
      {section === 'Guest list' && <GuestList shareLink={`${shareOrigin}/e/${event.shareToken}`} event={event} guests={filtered} functionId={functionId} setFunctionId={setFunctionId} query={query} setQuery={setQuery} status={status} setStatus={setStatus} onAdd={onAddGuest} onEdit={onEditGuest} onCheckIn={checkIn} onStatus={statusUpdate} onDelete={deleteGuest} onRefresh={onRefresh} onFail={onFail} onNotify={onNotify} />}
      {section === 'Travel plans' && <TravelPlans event={event} onEditGuest={onEditGuest} onRefresh={onRefresh} onNotify={onNotify} onFail={onFail} />}
      {section === 'Schedule' && <Schedule event={event} onAdd={onAddSchedule} onEdit={onEditSchedule} onDelete={deleteSchedule} />}
      {section === 'Live updates' && <Updates event={event} onAdd={onAddUpdate} onDelete={deleteUpdate} />}
      {section === 'Tasks' && <TaskBoard event={event} onAdd={onAddTask} onEdit={onEditTask} onDelete={(task) => deletePlanItem('tasks', task)} onToggle={toggleTask} onChecklist={addChecklist} />}
      {section === 'Vendors & budget' && <VendorsBudget event={event} onAddVendor={onAddVendor} onEditVendor={onEditVendor} onDeleteVendor={(vendor) => deletePlanItem('vendors', vendor)} onAddExpense={onAddExpense} onEditExpense={onEditExpense} onDeleteExpense={(expense) => deletePlanItem('expenses', expense)} onBudgetSave={saveBudget} />}
      {section === 'Guest page' && <GuestPageAdmin event={event} shareOrigin={shareOrigin} onShare={onShare} onRefresh={onRefresh} onNotify={onNotify} onFail={onFail} />}
      {section === 'Event settings' && <div className="panel"><div className="panelhead"><div><h3>Customize your celebration</h3><span className="muted small">Make the guest experience feel like yours</span></div></div><form onSubmit={saveSettings}>
        <Field label="Event name" name="name" defaultValue={event.name} required /><div className="field"><label>Event type</label><select className="select" name="type" defaultValue={event.type}>{['Wedding', 'Birthday', 'Engagement', 'Anniversary', 'Family gathering', 'Corporate event', 'Other celebration'].map((type) => <option key={type}>{type}</option>)}</select></div>
        <Field label="Hosts or names" name="hostNames" defaultValue={event.hostNames} /><Field label="Date" name="date" type="date" defaultValue={event.date} /><Field label="Location / venue" name="location" defaultValue={event.location} /><TextField label="Welcome message" name="welcome" defaultValue={event.welcome} rows={3} /><Field label="Dress code" name="dressCode" defaultValue={event.dressCode} /><Field label="Coordinator name" name="contactName" defaultValue={event.contactName} /><Field label="Coordinator phone" name="contactPhone" type="tel" defaultValue={event.contactPhone} /><Field label="Map link" name="mapUrl" type="url" defaultValue={event.mapUrl} placeholder="https://…" /><PhotoField label="Cover photo" name="cover" eventId={event.id} defaultValue={event.cover} onError={onNotify} />
        <label className="checkbox-label"><input name="allowPhotos" type="checkbox" defaultChecked={event.settings?.allowPhotos !== false} /> Let guests share photos on the guest page</label><Field label="Please reply by (optional)" name="rsvpDeadline" type="date" defaultValue={event.settings?.rsvpDeadline} /><div className="field"><label>Accent color</label><input name="accent" type="color" defaultValue={event.accent || '#31584a'} className="input color-input" /></div><label className="checkbox-label"><input name="allowSelfRsvp" type="checkbox" defaultChecked={event.settings?.allowSelfRsvp} /> Allow new guests to RSVP from the public page</label><button className="btn primary">Save event details</button>
      </form><hr className="rule" /><TeamPanel event={event} onNotify={onNotify} />{event.myRole !== 'editor' && <><hr className="rule" /><button className="btn danger" onClick={onDeleteEvent}>Delete this event</button></>}<hr className="rule" /><AccountPanel email={admin?.email} onDone={onNotify} /></div>}
    </div></section>;
}

function DeleteWorkspaceModal({ onClose, onDone }) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [typed, setTyped] = useState('');
  const submit = async (formEvent) => {
    formEvent.preventDefault(); setError(''); setBusy(true);
    try { await send('/api/workspace/delete', formObject(formEvent.currentTarget)); onDone(); }
    catch (e) { setError(e.message); setBusy(false); }
  };
  return <div className="modalbg open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="modal app-enter" role="dialog" aria-modal="true" aria-labelledby="del-title">
    <div className="eyebrow">Danger zone</div><h2 id="del-title">Delete this workspace?</h2>
    <p>This permanently deletes <b>all events and everything inside them</b> (guests, RSVPs, travel plans, schedule, updates, tasks, vendors, budget) and removes <b>everyone’s access</b>, including yours and your invited partners. Login accounts are kept. Guest links stop working. There is no undo.</p>
    <form onSubmit={submit}><Field label="Your password" name="password" type="password" required /><div className="field"><label htmlFor="confirm">Type DELETE to confirm</label><input className="input" id="confirm" name="confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="DELETE" /></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modalactions"><button type="button" className="btn outline" onClick={onClose}>Cancel</button><button className="btn danger" disabled={busy || typed.trim() !== 'DELETE'}>{busy ? 'Deleting…' : 'Delete everything'}</button></div></form></div></div>;
}
// Shrinks a photo in the browser (max 1400px, JPEG) so uploads are fast and small.
const shrinkImage = (file, max = 1400, quality = 0.82) => new Promise((resolve, reject) => {
  const img = new Image(); const url = URL.createObjectURL(file);
  img.onload = () => { const scale = Math.min(1, max / Math.max(img.width, img.height)); const canvas = document.createElement('canvas'); canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale); canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height); URL.revokeObjectURL(url); resolve(canvas.toDataURL('image/jpeg', quality)); };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that photo. Try a JPG or PNG.')); }; img.src = url;
});
function PhotoField({ label, name, eventId, defaultValue = '', onError }) {
  const [url, setUrl] = useState(defaultValue || ''); const [busy, setBusy] = useState(false);
  const choose = async (changeEvent) => {
    const file = changeEvent.target.files?.[0]; changeEvent.target.value = ''; if (!file) return;
    setBusy(true);
    try { const dataUrl = await shrinkImage(file); const result = await send(`/api/events/${eventId}/photo`, { dataUrl }); setUrl(result.url); }
    catch (error) { onError?.(error.message); } finally { setBusy(false); }
  };
  return <div className="field photo-field"><label>{label}</label><input type="hidden" name={name} value={url} />
    {safeUrl(url) && <img className="photo-preview" src={safeUrl(url)} alt="" />}
    <div className="photo-actions"><label className={`btn outline file-button ${busy ? 'busy' : ''}`}>{busy ? 'Uploading…' : url ? 'Change photo' : '＋ Add a photo'}<input type="file" accept="image/*" onChange={choose} disabled={busy || !eventId} /></label>{url && !busy && <button type="button" className="btn light" onClick={() => setUrl('')}>Remove</button>}</div></div>;
}
const attendingFn = (fn, guest) => { const answer = guest.fnRsvp?.[fn.id]; return answer ? answer === 'Attending' : guest.status === 'Confirmed'; };
const isInvited = (fn, guest) => fn.audience !== 'selected' || (fn.guestIds || []).includes(guest.id);
function AudiencePicker({ event, item }) {
  const [audience, setAudience] = useState(item?.audience === 'selected' ? 'selected' : 'all');
  const [ids, setIds] = useState(() => new Set(item?.guestIds || []));
  const guests = event?.guests || [];
  const groups = [...new Set(guests.map((guest) => guest.group).filter(Boolean))];
  const toggle = (guestId) => setIds((previous) => { const next = new Set(previous); if (next.has(guestId)) next.delete(guestId); else next.add(guestId); return next; });
  const addGroup = (group) => setIds((previous) => new Set([...previous, ...guests.filter((guest) => guest.group === group).map((guest) => guest.id)]));
  return <div className="field audience"><label>Who is invited to this function?</label>
    <select className="select" value={audience} onChange={(changeEvent) => setAudience(changeEvent.target.value)}><option value="all">Everyone on the guest list</option><option value="selected">Only selected guests</option></select>
    <input type="hidden" name="audience" value={audience} /><input type="hidden" name="guestIds" value={JSON.stringify([...ids])} />
    {audience === 'selected' && <div className="audience-list">
      <div className="audience-tools"><button type="button" className="linkbtn" onClick={() => setIds(new Set(guests.map((guest) => guest.id)))}>Select all</button><button type="button" className="linkbtn" onClick={() => setIds(new Set())}>Clear</button><span className="muted tiny">{ids.size} of {guests.length} selected</span></div>
      {groups.length > 0 && <div className="audience-groups"><span className="muted tiny">Add a whole group:</span>{groups.map((group) => <button type="button" className="chip" key={group} onClick={() => addGroup(group)}>＋ {group}</button>)}</div>}
      {guests.map((guest) => <label className="checkbox-label" key={guest.id}><input type="checkbox" checked={ids.has(guest.id)} onChange={() => toggle(guest.id)} /> {guest.name}{guest.group && <span className="muted tiny"> · {guest.group}</span>}</label>)}
      {!guests.length && <p className="muted small">Add guests first, then choose who is invited.</p>}
    </div>}
  </div>;
}
function CateringPanel({ event }) {
  const guests = event.guests || []; const people = (guest) => 1 + (Number(guest.plusOnes) || 0);
  const confirmed = guests.filter((guest) => guest.status === 'Confirmed'); const pending = guests.filter((guest) => guest.status === 'Pending');
  const headcount = confirmed.reduce((n, guest) => n + people(guest), 0); const maybe = pending.reduce((n, guest) => n + people(guest), 0);
  const diets = new Map(); confirmed.forEach((guest) => { const label = (guest.dietary || '').trim(); if (label) { const key = label.toLowerCase(); diets.set(key, { label, n: (diets.get(key)?.n || 0) + 1 }); } });
  const functions = [...(event.schedule || [])].sort(sortSchedule).map((fn) => ({ fn, n: guests.filter((guest) => isInvited(fn, guest) && attendingFn(fn, guest)).reduce((sum, guest) => sum + people(guest), 0), invited: guests.filter((guest) => isInvited(fn, guest)).length }));
  if (!guests.length) return null;
  return <div className="panel panel-spaced"><div className="panelhead"><div><h3>Catering & headcount</h3><span className="muted small">Numbers your caterer will ask for</span></div></div>
    <div className="budget-numbers"><div><small>Confirmed headcount</small><strong>{headcount}</strong></div><div><small>Awaiting reply (up to)</small><strong>+{maybe}</strong></div><div><small>Dietary needs</small><strong>{[...diets.values()].reduce((n, d) => n + d.n, 0)}</strong></div></div>
    {diets.size > 0 && <div className="audience-groups">{[...diets.values()].map((d) => <span className="chip" key={d.label}>{d.label} · {d.n}</span>)}</div>}
    {functions.length > 0 && <><div className="sidecaption cat-caption">Attending each function</div>{functions.map(({ fn, n, invited }) => <div className="cat-row" key={fn.id}><span>{fn.title}</span><span className="muted small">{invited} invited</span><b>{n}</b></div>)}</>}
  </div>;
}
function CategoryBars({ expenses, money }) {
  const totals = new Map(); expenses.forEach((expense) => { const key = (expense.category || 'Other').trim() || 'Other'; totals.set(key, (totals.get(key) || 0) + (Number(expense.amount) || 0)); });
  const rows = [...totals.entries()].sort((a, b) => b[1] - a[1]); const max = rows[0]?.[1] || 1;
  if (!rows.length) return null;
  return <div className="cat-bars"><div className="sidecaption cat-caption">Spending by category</div>{rows.map(([label, amount]) => <div className="cat-bar" key={label}><div className="cat-bar-top"><span>{label}</span><b>{money(amount)}</b></div><div className="budget-track"><i style={{ width: `${Math.max(3, Math.round(amount / max * 100))}%` }} /></div></div>)}</div>;
}
function MemoriesWall({ event, me, live = false }) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [extra, setExtra] = useState([]); const [open, setOpen] = useState(null);
  const base = event.memories || []; const photos = [...base, ...extra.filter((m) => !base.some((x) => x.id === m.id))].slice(-24).reverse();
  const submit = async (formEvent) => {
    formEvent.preventDefault(); setError(''); const form = formEvent.currentTarget; const values = formObject(form); const file = form.elements.photo?.files?.[0];
    if (!file) return setError('Please choose a photo to share.');
    setBusy(true);
    try { const dataUrl = await shrinkImage(file, 1280, 0.78); const result = await send(`/api/public/${event.shareToken}/memory`, { code: guestCode, caption: values.caption, dataUrl }); setExtra((list) => [...list, result.memory]); form.reset(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return <section className={`guestpanel memories ${live ? 'live-day' : ''}`} aria-labelledby={live ? 'memories-live' : 'memories-title'}><div className="eyebrow">{live ? '● Happening today' : 'Moments'}</div><h2 id={live ? 'memories-live' : 'memories-title'}>{live ? 'Capture the moment' : 'Share your photos'}</h2>
    {live && <p className="muted small">It’s the celebration! Snap a photo and add it to the shared wall for everyone.</p>}
    {me ? <form onSubmit={submit}><div className="field"><input className="input" name="caption" placeholder="Caption (optional)" maxLength={140} /></div>
      <div className="field"><input className="input" type="file" name="photo" accept="image/jpeg,image/png,image/webp" capture={live ? 'environment' : undefined} /></div>
      {error && <div className="form-error" role="alert">{error}</div>}<button className="btn primary" disabled={busy}>{busy && <Spinner size={14} />}{busy ? 'Uploading…' : live ? '📷 Add to the wall' : 'Share photo 📷'}</button></form>
      : <p className="muted small">Open your personal invitation link to share photos from the celebration.</p>}
    {photos.length > 0 && <div className="memory-grid">{photos.map((m) => safeUrl(m.imageUrl) && <button type="button" className="memory" key={m.id} onClick={() => setOpen(m)} aria-label={`Photo by ${m.name}`}><img src={safeUrl(m.imageUrl)} alt={m.caption || `Photo by ${m.name}`} loading="lazy" /></button>)}</div>}
    {open && <div className="lightbox" onClick={() => setOpen(null)} role="dialog" aria-label="Photo"><img src={safeUrl(open.imageUrl)} alt={open.caption || ''} /><p>{open.caption && <b>{open.caption} · </b>}{open.name}</p><Btn className="btn light" busyText="Saving…" onClick={(e) => { e.stopPropagation(); return downloadUrl(safeUrl(open.imageUrl), `${event.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${open.id}.jpg`); }} onError={() => window.open(safeUrl(open.imageUrl), '_blank', 'noopener')}>⤓ Save photo</Btn></div>}
  </section>;
}
function WishesWall({ event, me }) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [sent, setSent] = useState(false); const [extra, setExtra] = useState([]);
  const wishes = [...(event.wishes || []), ...extra.filter((w) => !(event.wishes || []).some((x) => x.id === w.id))].slice(-12).reverse();
  const submit = async (formEvent) => {
    formEvent.preventDefault(); setError(''); setBusy(true); const form = formEvent.currentTarget;
    try { const result = await send(`/api/public/${event.shareToken}/wish`, { ...formObject(form), code: guestCode }); setExtra((list) => [...list, result.wish]); form.reset(); setSent(true); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return <section className="guestpanel wishes" aria-labelledby="wishes-title"><div className="eyebrow">Blessings & wishes</div><h2 id="wishes-title">Leave a note for the couple</h2>
    <form onSubmit={submit}>{me ? <p className="muted small">Posting as <b>{me.name}</b></p> : <div className="field"><input className="input" name="name" placeholder="Your name" maxLength={80} required /></div>}<div className="field"><textarea className="textarea" name="message" rows={3} maxLength={400} placeholder="Write your wishes…" required /></div>
      {error && <div className="form-error" role="alert">{error}</div>}{sent && <p className="muted small">Thank you — your message is on the wall ♡</p>}<button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send blessings ♡'}</button></form>
    <div className="wish-list">{wishes.map((wish) => <div className="wish" key={wish.id}><p>“{wish.message}”</p><span>— {wish.name}</span></div>)}</div></section>;
}
function TeamPanel({ event, onNotify }) {
  const [members, setMembers] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isOwner = event.myRole !== 'editor';
  useEffect(() => { let live = true; request(`/api/events/${event.id}/members`).then((data) => live && setMembers(data.members)).catch((e) => live && setError(e.message)); return () => { live = false; }; }, [event.id]);
  const invite = async (formEvent) => {
    formEvent.preventDefault(); setError(''); setBusy(true); const form = formEvent.currentTarget;
    try { const data = await send(`/api/events/${event.id}/members`, formObject(form)); setMembers(data.members); form.reset(); onNotify('Added — share their email and temporary password with them'); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const remove = async (member) => {
    if (!window.confirm(`Remove ${member.name || member.email} from this event?`)) return;
    try { const data = await erase(`/api/events/${event.id}/members/${member.userId}`); setMembers(data.members); onNotify('Removed from the team'); } catch (e) { setError(e.message); }
  };
  return <div className="team-panel"><h3>Team</h3><p className="muted small">Invite your partner or planner. They sign in with their own email and can edit guests, schedule, tasks and budget.</p>
    {members === null && !error && <p className="muted small">Loading…</p>}
    {(members || []).map((m) => <div className="guestrow" key={m.userId}><div className="guestperson"><div className="guestavatar">{initials(m.name || m.email)}</div><div><b>{m.name || m.email}</b><small>{m.email}</small></div></div><span className="pill Confirmed">{m.role === 'owner' ? 'Owner' : 'Can edit'}</span>{isOwner && m.role !== 'owner' && <button className="iconbtn" aria-label={`Remove ${m.email}`} onClick={() => remove(m)}>✕</button>}</div>)}
    {isOwner ? <form onSubmit={invite} className="team-invite"><Field label="Their name" name="name" placeholder="e.g. Karan" /><Field label="Their email" name="email" type="email" placeholder="partner@example.com" required /><Field label="Temporary password (10+ characters)" name="password" type="password" minLength={10} placeholder="Share this with them privately" /><p className="muted tiny">If they already have a Mehfil login, leave the password empty — they just get access.</p><button className="btn primary" disabled={busy}>{busy ? 'Adding…' : '＋ Invite to this event'}</button></form> : <p className="muted small">Only the event owner can invite people.</p>}
    {error && <div className="form-error">{error}</div>}</div>;
}
function AttentionPanel({ event, setSection }) {
  const items = needsAttention(event, new Date().toLocaleDateString('en-CA'));
  return <div className="panel attention"><h3>Needs attention</h3>
    {items.length ? items.map((item) => <button type="button" className="attention-row" key={item.section} onClick={() => { haptic(); setSection(item.section); }}><b>{item.count}</b><span>{item.label}</span><i aria-hidden="true">›</i></button>) : <p className="muted small">All caught up. Nothing is waiting on you.</p>}
  </div>;
}
function ActivityFeed({ eventId }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    let live = true; const load = () => request(`/api/events/${eventId}/activity`).then((r) => live && setList(r.activity || [])).catch(() => live && setList((old) => old || []));
    load(); const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    return () => { live = false; window.clearInterval(timer); };
  }, [eventId]);
  if (!list?.length) return null;
  return <div className="panel activity-feed"><h3>Recent activity</h3>{list.slice(0, 8).map((item) => <div className="feed-row" key={item.id}><span>{item.text}</span><small>{ago(item.createdAt)}</small></div>)}</div>;
}
const ago = (iso) => { const s = Math.max(0, (Date.now() - new Date(iso)) / 1000); return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`; };
function UpNext({ event, schedule }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 60000); return () => window.clearInterval(timer); }, []);
  const next = nextFunction(schedule, now); if (!next) return null;
  const { fn, at } = next; const minutes = Math.round((at - now) / 60000);
  const when = minutes <= 0 ? 'Happening now' : minutes < 60 ? `In ${minutes} min` : minutes < 1440 ? `In ${Math.round(minutes / 60)} h` : `In ${Math.round(minutes / 1440)} days`;
  const map = safeUrl(fn.mapUrl) || safeUrl(event.mapUrl);
  return <div className="upnext"><div><div className="eyebrow">{when}</div><b>{fn.title}</b><span>{[fn.time, fn.venue, fn.dressCode].filter(Boolean).join(' · ')}</span></div>{map && <a className="btn outline" href={map} target="_blank" rel="noreferrer">Directions ↗</a>}</div>;
}
function Overview({ event, onAddGuest, setSection }) {
  const guests = event.guests || []; const confirmed = guests.filter((guest) => guest.status === 'Confirmed').length;
  const schedule = [...(event.schedule || [])].sort(sortSchedule); const lastUpdate = event.updates?.at(-1);
  return <><div className="detail-banner" style={{ background: `linear-gradient(110deg,${event.accent || '#31584a'},#9aa68d 75%,#d0b48b)` }}><div className="eyebrow">{event.type || 'Celebration'}{event.hostNames ? ` · ${event.hostNames}` : ''}</div><h1>{event.name}</h1><p>{formatDate(event.date)} &nbsp;·&nbsp; {event.location || 'Location to be decided'}</p><Sparkles count={10} /><Countdown date={event.date} /></div>
    <div className="detailstats"><DetailStat label="Invited guests" value={guests.length} /><DetailStat label="Confirmed" value={confirmed} /><DetailStat label="Awaiting reply" value={guests.filter((guest) => guest.status === 'Pending').length} /><DetailStat label="Functions" value={schedule.length} /></div>
    <AttentionPanel event={event} setSection={setSection} />
    <ActivityFeed eventId={event.id} />
    <div className="panel panel-spaced ringpanel"><RsvpRing confirmed={confirmed} pending={guests.filter((g) => g.status === 'Pending').length} declined={guests.filter((g) => g.status === 'Declined').length} /><div className="ringlegend"><h3>RSVP pulse</h3><span><i className="dot ok" />Confirmed <b>{confirmed}</b></span><span><i className="dot wait" />Awaiting <b>{guests.filter((g) => g.status === 'Pending').length}</b></span><span><i className="dot no" />Declined <b>{guests.filter((g) => g.status === 'Declined').length}</b></span><span className="muted small">Headcount incl. plus-ones: <b>{guests.filter((g) => g.status === 'Confirmed').reduce((n, g) => n + 1 + (Number(g.plusOnes) || 0), 0)}</b></span></div></div>
    <CateringPanel event={event} />
    <div className="detailgrid"><div className="panel"><div className="panelhead"><h3>Guest responses</h3><button className="linkbtn" onClick={() => setSection('Guest list')}>Manage →</button></div>{guests.slice(0, 5).map((guest) => <GuestLine key={guest.id} guest={guest} />)}{!guests.length && <p className="muted small">Your guest list is ready when you are.</p>}<button className="btn light full-width" onClick={onAddGuest}>＋ Add a guest</button></div>
      <div><div className="panel"><div className="panelhead"><h3>Coming up</h3><button className="linkbtn" onClick={() => setSection('Schedule')}>Full itinerary →</button></div>{schedule.slice(0, 4).map((item) => <ScheduleLine key={item.id} item={item} />)}{!schedule.length && <p className="muted small">Add your first schedule item.</p>}</div><div className="panel panel-spaced"><div className="panelhead"><h3>Latest update</h3><button className="linkbtn" onClick={() => setSection('Live updates')}>All updates →</button></div>{lastUpdate ? <Announcement item={lastUpdate} /> : <p className="muted small">Share an update with your guests.</p>}</div></div></div></>;
}
function DetailStat({ label, value }) { return <div className="detailstat"><small>{label}</small><strong>{typeof value === 'number' ? <CountUp value={value} /> : value}</strong></div>; }
function GuestLine({ guest }) { return <div className="guestrow"><div className="guestperson"><div className="guestavatar">{initials(guest.name)}</div><div><b>{guest.name}</b><small>{guest.group || 'Guest'}</small></div></div><StatusPill status={guest.status} /></div>; }
function StatusPill({ status }) { return <span className={`pill ${status}`}>{status}</span>; }
function ScheduleLine({ item }) { return <div className="scheduleitem"><div className="stime">{item.time || formatDate(item.date)}</div><div><div className="sname">{item.title}</div><div className="sinfo">{item.date ? `${formatDate(item.date)} · ` : ''}{item.venue || ''}{item.dressCode ? ` · ${item.dressCode}` : ''}</div></div></div>; }
function Announcement({ item }) { return <div className="notice"><b>{item.title}</b>{safeUrl(item.imageUrl) && <img className="update-photo" src={safeUrl(item.imageUrl)} alt="" loading="lazy" />}<p>{item.message}</p><span className="muted tiny">{item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}</span></div>; }

function GuestList({ shareLink, event, guests, functionId, setFunctionId, query, setQuery, status, setStatus, onAdd, onEdit, onCheckIn, onStatus, onDelete, onRefresh, onNotify, onFail }) {
  const [importing, setImporting] = useState(false); const [scanning, setScanning] = useState(false); const [reminding, setReminding] = useState(false);
  const personalLink = (guest) => guest.inviteCode ? `${shareLink}?g=${guest.inviteCode}` : shareLink;
  const copyLink = async (guest) => { const link = personalLink(guest); try { await navigator.clipboard.writeText(link); onNotify(`Personal link for ${guest.name} copied`); } catch { window.prompt('Copy their personal link:', link); } };
  const resetLink = async (guest) => { if (!window.confirm(`Create a new personal link for ${guest.name}? Their old link will stop working.`)) return; try { await send(`/api/events/${event.id}/guests/${guest.id}/reset-link`, {}); await onRefresh(); onNotify('New link created — share it with them again'); } catch (error) { onFail(error.message, () => resetLink(guest)); } };
  // WhatsApp click-to-chat: needs a phone number in the guest's contact (10 digits = India, or full international digits).
  const waLink = (guest) => {
    if (!shareLink || (guest.contact || '').includes('@')) return '';
    const digits = (guest.contact || '').replace(/\D/g, ''); if (digits.length < 10) return '';
    const phone = digits.length === 10 ? `91${digits}` : digits.replace(/^0+/, '');
    const when = event.date ? ` on ${formatDate(event.date)}` : '';
    const text = guest.status === 'Pending'
      ? `Hi ${guest.name}, a gentle reminder to reply for ${event.name}${when}. You can RSVP and see every function here: ${personalLink(guest)}`
      : `Hi ${guest.name}, you're warmly invited to ${event.name}${when}. See your personal invitation, the schedule, venues and RSVP here: ${personalLink(guest)}`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  };
  const exportCsv = async () => {
    const columns = ['name', 'group', 'tableName', 'contact', 'status', 'plusOnes', 'dietary', 'checkedIn', 'note'];
    const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csv = [columns.join(','), ...(event.guests || []).map((guest) => columns.map((key) => quote(guest[key])).join(','))].join('\r\n');
    await saveFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${event.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-guests.csv`);
  };
  const importCsv = async (changeEvent) => {
    const file = changeEvent.target.files?.[0]; if (!file) return;
    setImporting(true);
    try {
      const rows = parseCsv(await file.text());
      if (rows.length < 2) throw new Error('The CSV needs a header row and at least one guest.');
      const headers = rows[0].map((header) => header.toLowerCase().trim());
      if (!headers.includes('name')) throw new Error('Add a “name” column to the CSV.');
      let added = 0;
      for (const row of rows.slice(1)) {
        const guest = Object.fromEntries(headers.map((header, index) => [header, row[index] || '']));
        if (!guest.name) continue;
        await send(`/api/events/${event.id}/guests`, { name: guest.name, group: guest.group || '', contact: guest.contact || guest.email || guest.phone || '', plusOnes: Number(guest.plusones || guest['plus ones'] || 0), dietary: guest.dietary || '', status: 'Pending' }); added++;
      }
      await onRefresh(); onNotify(`${added} guests imported`);
    } catch (error) { onNotify(error.message); }
    finally { setImporting(false); changeEvent.target.value = ''; }
  };
  return <div className="panel"><div className="panelhead"><div><h3>Guest list</h3><span className="muted small">{event.guests?.length || 0} guests · {(event.guests || []).filter((guest) => guest.checkedIn).length} checked in</span></div><div className="panel-actions"><button className="btn outline" onClick={() => setScanning(true)}>▣ Scan check-in</button><button className="btn outline" onClick={() => setReminding(true)}>🔔 Remind pending</button></div></div>
    <div className="tabletools"><input className="input" placeholder="Search guests or groups…" value={query} onChange={(eventValue) => setQuery(eventValue.target.value)} /><select className="select status-filter" value={status} onChange={(eventValue) => setStatus(eventValue.target.value)}><option value="">All responses</option><option>Confirmed</option><option>Pending</option><option>Declined</option></select>{(event.schedule || []).length > 0 && <select className="select status-filter" value={functionId} onChange={(changeEvent) => setFunctionId(changeEvent.target.value)} aria-label="Filter by function"><option value="">All functions</option>{[...(event.schedule || [])].sort(sortSchedule).map((fn) => <option key={fn.id} value={fn.id}>{fn.title}</option>)}</select>}<label className={`btn outline file-button ${importing ? 'busy' : ''}`}>{importing ? 'Importing…' : 'Import CSV'}<input type="file" accept=".csv,text/csv" onChange={importCsv} disabled={importing} /></label><button className="btn outline" onClick={exportCsv}>Export CSV</button></div>
    <div className="tablewrap"><table className="data-table"><thead><tr><th>Guest</th><th>Group</th><th>RSVP</th><th>Guests</th><th>Travel plan</th><th>Check-in</th><th></th></tr></thead><tbody>{guests.map((guest) => <tr key={guest.id}><td>{guest.name}<br /><span className="muted">{guest.contact || ''}</span></td><td>{guest.group || '—'}{guest.tableName && <><br /><span className="muted">{guest.tableName}</span></>}</td><td><select className="select status-select" value={guest.status} onChange={(eventValue) => onStatus(guest, eventValue.target.value)}><option>Confirmed</option><option>Pending</option><option>Declined</option></select></td><td>{1 + (Number(guest.plusOnes) || 0)}</td><td>{guest.travel?.arrivalDate ? `${formatDate(guest.travel.arrivalDate)} · ${guest.travel.arrivalMode || 'Mode not set'}` : 'Not shared'}</td><td><button className={`btn ${guest.checkedIn ? 'light' : 'outline'} checkin-btn`} onClick={() => onCheckIn(guest)}>{guest.checkedIn ? '✓ Here' : 'Check in'}</button></td><td className="row-actions"><button className="iconbtn" title="Copy personal invitation link" aria-label={`Copy personal link for ${guest.name}`} onClick={() => copyLink(guest)}>🔗</button><button className="iconbtn" title="Make a new link (the old one stops working)" aria-label={`Reset link for ${guest.name}`} onClick={() => resetLink(guest)}>↻</button>{waLink(guest) && <a className="iconbtn" title={guest.status === 'Pending' ? 'Send reminder on WhatsApp' : 'Message on WhatsApp'} href={waLink(guest)} target="_blank" rel="noreferrer">💬</a>}<button className="iconbtn" title="Edit guest" onClick={() => onEdit(guest)}>✎</button><button className="iconbtn" title="Remove guest" onClick={() => onDelete(guest)}>×</button></td></tr>)}{!guests.length && <tr><td colSpan="7" className="muted">No guests match. Add someone to get started.</td></tr>}</tbody></table></div>
    {scanning && <CheckInScanner event={event} onClose={() => setScanning(false)} onDone={onRefresh} />}
    {reminding && <RemindModal event={event} waLink={waLink} onClose={() => setReminding(false)} onRefresh={onRefresh} />}
  </div>;
}
function CheckInScanner({ event, onClose, onDone }) {
  const videoRef = useRef(null); const busy = useRef(false); const last = useRef({ code: '', at: 0 });
  const [camera, setCamera] = useState('starting'); const [result, setResult] = useState(null); const [manual, setManual] = useState('');
  const submitCode = useCallback(async (raw) => {
    const code = parseQr(raw); if (!code) { setResult({ bad: 'That isn’t a Mehfil guest code.' }); return; }
    if (busy.current) return; busy.current = true;
    try { const r = await send(`/api/events/${event.id}/checkin`, { code }); setResult(r); if (!r.already) playChime(true); navigator.vibrate?.(r.already ? [80, 60, 80] : 120); onDone?.(); }
    catch (error) { setResult({ bad: error.message }); }
    finally { window.setTimeout(() => { busy.current = false; }, 1500); }
  }, [event.id, onDone]);
  useEffect(() => {
    let stream; let frame = 0; let stopped = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        const video = videoRef.current; if (!video || stopped) return; video.srcObject = stream; await video.play(); setCamera('scanning');
        const { default: jsQR } = await import('jsqr'); const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const tick = () => {
          if (stopped) return;
          if (video.readyState >= 2 && video.videoWidth && !busy.current) {
            const scale = Math.min(1, 640 / video.videoWidth); canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale); ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const hit = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
            if (hit?.data && (hit.data !== last.current.code || Date.now() - last.current.at > 4000)) { last.current = { code: hit.data, at: Date.now() }; submitCode(hit.data); }
          }
          frame = requestAnimationFrame(tick);
        };
        tick();
      } catch { setCamera('unavailable'); }
    })();
    return () => { stopped = true; cancelAnimationFrame(frame); stream?.getTracks().forEach((track) => track.stop()); };
  }, [submitCode]);
  const g = result?.guest;
  return <div className="modalbg open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="modal scanner app-enter" role="dialog" aria-modal="true" aria-labelledby="scan-title"><div className="eyebrow">At the entrance</div><h2 id="scan-title">Scan guest check-in</h2>
    <div className="scan-view">{camera !== 'unavailable' ? <video ref={videoRef} playsInline muted /> : <p className="muted small">The camera isn’t available (it needs permission and a secure page). Type a guest’s code below instead.</p>}{camera === 'starting' && <div className="scan-wait"><Spinner size={22} label="Starting camera" /></div>}</div>
    {result && <div className={`scan-result ${result.bad ? 'bad' : result.already ? 'already' : 'ok'}`} role="status">{result.bad ? result.bad : <><b>{result.already ? 'Already checked in' : '✓ Welcome'} · {g.name}</b><span>Party of {g.party}{g.table ? ` · ${g.table}` : ''}{g.group ? ` · ${g.group}` : ''}{g.status !== 'Confirmed' ? ` · RSVP ${g.status}` : ''}</span>{g.dietary && <small>Dietary: {g.dietary}</small>}<small>{result.checkedIn} of {result.total} checked in</small></>}</div>}
    <form className="scan-manual" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) { submitCode(manual); setManual(''); } }}><input className="input" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Or type a guest code" aria-label="Guest code" /><button className="btn outline">Check in</button></form>
    <div className="modalactions"><button type="button" className="btn primary" onClick={onClose}>Done</button></div></div></div>;
}
function RemindModal({ event, waLink, onClose, onRefresh }) {
  const pending = (event.guests || []).filter((guest) => guest.status === 'Pending'); const [message, setMessage] = useState(''); const [result, setResult] = useState(null); const [error, setError] = useState('');
  const sendReminder = async () => { setError(''); try { const r = await send(`/api/events/${event.id}/remind`, { message }); setResult(r); await onRefresh(); } catch (e) { setError(e.message); } };
  const rest = result ? result.withoutPush.map((p) => (event.guests || []).find((guest) => guest.id === p.id)).filter(Boolean) : [];
  return <div className="modalbg open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="modal app-enter" role="dialog" aria-modal="true" aria-labelledby="remind-title"><div className="eyebrow">Gentle nudge</div><h2 id="remind-title">Remind guests who haven’t replied</h2>
    {!result ? <><p>{pending.length} {pending.length === 1 ? 'guest has' : 'guests have'} not replied yet. A notification with sound goes to everyone who turned notifications on. You can then message the rest on WhatsApp.</p>
      <div className="field"><label htmlFor="remind-msg">Message (optional)</label><textarea id="remind-msg" className="textarea" rows={3} maxLength={140} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="We’d love to know if you can join us — please reply to your invitation." /></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modalactions"><button type="button" className="btn outline" onClick={onClose}>Cancel</button><Btn className="btn primary" onClick={sendReminder} busyText="Sending…" disabled={!pending.length} onError={setError}>Send reminder</Btn></div></>
    : <><p><b>{result.reached}</b> of {result.pending} pending {result.pending === 1 ? 'guest was' : 'guests were'} notified on their phones.{rest.length ? ` ${rest.length} haven’t turned on notifications — reach them on WhatsApp:` : ''}</p>
      <div className="remind-list">{rest.map((guest) => <div className="guestrow" key={guest.id}><div className="update-grow"><b>{guest.name}</b><small>{guest.contact || 'No phone number saved'}</small></div>{waLink(guest) ? <a className="btn outline" href={waLink(guest)} target="_blank" rel="noreferrer">💬 WhatsApp</a> : <span className="muted tiny">no phone</span>}</div>)}</div>
      <div className="modalactions"><button type="button" className="btn primary" onClick={onClose}>Done</button></div></>}
  </div></div>;
}
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let index = 0; index < text.length; index++) { const char = text[index];
    if (quoted) { if (char === '"' && text[index + 1] === '"') { cell += '"'; index++; } else if (char === '"') quoted = false; else cell += char; }
    else if (char === '"') quoted = true; else if (char === ',') { row.push(cell.trim()); cell = ''; }
    else if (char === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; } else if (char !== '\r') cell += char;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

function TravelPlans({ event, onEditGuest, onRefresh, onNotify, onFail }) {
  const [pickupFor, setPickupFor] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const guests = event.guests || [];
  const hasPlan = (guest) => Boolean(guest.travel && Object.values(guest.travel).some(Boolean));
  const plans = guests.filter(hasPlan);
  const filtered = guests.filter((guest) => {
    const matchesFilter = filter === 'all' || (filter === 'shared' ? hasPlan(guest) : !hasPlan(guest));
    return matchesFilter && `${guest.name} ${guest.group} ${guest.travel?.arrivalMode || ''} ${guest.travel?.arrivalPlace || ''}`.toLowerCase().includes(query.toLowerCase());
  });
  const dateTime = (date, time) => [date ? formatDate(date) : '', time || ''].filter(Boolean).join(' · ') || 'Not provided';
  const csvCell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const exportTravel = async () => {
    const columns = ['name', 'group', 'peopleTravelling', 'arrivalDate', 'arrivalTime', 'arrivalMode', 'arrivalPlace', 'flightOrTrainNumber', 'returnDate', 'returnTime', 'returnMode', 'returnPlace'];
    const content = [columns.join(','), ...guests.map((guest) => {
      const travel = guest.travel || {};
      return [guest.name, guest.group, 1 + Number(guest.plusOnes || 0), travel.arrivalDate, travel.arrivalTime, travel.arrivalMode, travel.arrivalPlace, travel.serviceNumber, travel.returnDate, travel.returnTime, travel.returnMode, travel.returnPlace].map(csvCell).join(',');
    })].join('\r\n');
    await saveFile(new Blob([content], { type: 'text/csv;charset=utf-8' }), `${event.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-travel-plans.csv`);
  };
  const routeSummary = (travel, prefix) => {
    const mode = travel?.[`${prefix}Mode`]; const place = travel?.[`${prefix}Place`];
    return <div className="travel-route"><b>{dateTime(travel?.[`${prefix}Date`], travel?.[`${prefix}Time`])}</b><span>{[mode, place].filter(Boolean).join(' · ') || 'Mode or station not provided'}</span>{prefix === 'arrival' && travel?.serviceNumber && <small>Flight/train: {travel.serviceNumber}</small>}</div>;
  };
  return <div className="travel-admin app-enter"><div className="detailstats travel-stats"><DetailStat label="Guest plans received" value={`${plans.length} / ${guests.length}`} /><DetailStat label="People travelling" value={plans.reduce((sum, guest) => sum + 1 + Number(guest.plusOnes || 0), 0)} /><DetailStat label="Awaiting details" value={guests.length - plans.length} /></div>
    <div className="panel"><div className="panelhead"><div><h3>Guest travel plans</h3><span className="muted small">Arrival and return details are visible to event admins only.</span></div><button className="btn outline" onClick={exportTravel}>Export travel list</button></div>
      <div className="tabletools"><input className="input" placeholder="Search guest, transport, or station…" value={query} onChange={(eventValue) => setQuery(eventValue.target.value)} /><select className="select status-filter" value={filter} onChange={(eventValue) => setFilter(eventValue.target.value)}><option value="all">All guests</option><option value="shared">Plan shared</option><option value="missing">Awaiting details</option></select></div>
      {filtered.map((guest) => { const travel = guest.travel || {}; return <article className="travel-plan-card" key={guest.id}><div className="travel-person"><div className="guestavatar">{initials(guest.name)}</div><div><b>{guest.name}</b><small>{guest.group || 'Guest'} · {1 + Number(guest.plusOnes || 0)} travelling</small></div><span className={`pill ${hasPlan(guest) ? 'Confirmed' : 'Pending'}`}>{hasPlan(guest) ? 'Plan shared' : 'Awaiting'}</span><button className="btn outline travel-edit" onClick={() => onEditGuest(guest)}>{hasPlan(guest) ? 'Edit details' : 'Add details'}</button></div>
        <div className="pickup-line">{guest.pickup ? <span>🚗 {[guest.pickup.time, guest.pickup.place].filter(Boolean).join(' · ')} — {[guest.pickup.driver, guest.pickup.vehicle].filter(Boolean).join(' · ') || 'driver to be added'}</span> : <span className="muted">No pickup assigned</span>}<button className="btn outline travel-edit" onClick={() => setPickupFor(guest)}>{guest.pickup ? 'Edit pickup' : 'Assign pickup'}</button></div>
        {hasPlan(guest) && <div className="travel-route-grid"><div><span className="travel-label">ARRIVAL</span>{routeSummary(travel, 'arrival')}</div><div><span className="travel-label">RETURN</span>{routeSummary(travel, 'return')}</div></div>}
      </article>; })}
      {!filtered.length && <p className="muted small">No guests match this filter.</p>}
    </div>
    {pickupFor && <PickupModal guest={pickupFor} event={event} onClose={() => setPickupFor(null)} onSaved={async () => { setPickupFor(null); await onRefresh(); onNotify('Pickup saved — the guest will see it on their page'); }} onFail={onFail} />}
  </div>;
}

function PickupModal({ guest, event, onClose, onSaved, onFail }) {
  const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const p = guest.pickup || {}; const arrival = guest.travel || {};
  const save = async (formEvent) => {
    formEvent.preventDefault(); setError(''); setSaving(true); const values = formObject(formEvent.currentTarget);
    try { await update(`/api/events/${event.id}/guests/${guest.id}`, { pickup: values }); await onSaved(); }
    catch (e) { setError(e.message); onFail?.(e.message); } finally { setSaving(false); }
  };
  return <div className="modalbg open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="modal app-enter" role="dialog" aria-modal="true" aria-labelledby="pickup-title"><div className="eyebrow">Arrival help</div><h2 id="pickup-title">Pickup for {guest.name}</h2>
    <p>{arrival.arrivalDate ? `Arriving ${formatDate(arrival.arrivalDate)}${arrival.arrivalTime ? ` at ${arrival.arrivalTime}` : ''}${arrival.arrivalPlace ? ` · ${arrival.arrivalPlace}` : ''}.` : 'They haven’t shared arrival details yet.'} Leave everything empty and save to clear the pickup.</p>
    <form onSubmit={save}><Field label="Pickup time" name="time" defaultValue={p.time || arrival.arrivalTime} placeholder="e.g. 2:30 PM" /><Field label="Pickup place" name="place" defaultValue={p.place || arrival.arrivalPlace} placeholder="e.g. Jaipur Airport, Gate 2" /><Field label="Driver name" name="driver" defaultValue={p.driver} /><Field label="Driver phone" name="phone" defaultValue={p.phone} /><Field label="Vehicle" name="vehicle" defaultValue={p.vehicle} placeholder="e.g. White Innova · RJ14 AB 1234" /><Field label="Note for the guest" name="note" defaultValue={p.note} />
      {error && <div className="form-error" role="alert">{error}</div>}<div className="modalactions"><button type="button" className="btn outline" onClick={onClose}>Cancel</button><button className="btn primary" disabled={saving}>{saving && <Spinner size={14} />}{saving ? 'Saving…' : 'Save pickup'}</button></div></form></div></div>;
}
function Schedule({ event, onAdd, onEdit, onDelete }) {
  const items = [...(event.schedule || [])].sort(sortSchedule); const guests = event.guests || [];
  return <div className="panel"><div className="panelhead"><div><h3>Functions & itinerary</h3><span className="muted small">Haldi, tilak, mehendi, wedding, reception — each with its own venue and guest list</span></div><button className="btn primary" onClick={onAdd}>＋ Add function</button></div>
    {items.map((item) => { const invited = guests.filter((guest) => isInvited(item, guest)); const coming = invited.filter((guest) => attendingFn(item, guest)).reduce((n, guest) => n + 1 + (Number(guest.plusOnes) || 0), 0);
      return <div className="guestrow schedule-row" key={item.id}><div className="schedule-row-main"><div className="stime">{item.time || formatDate(item.date)}</div><div><b>{item.title}</b><small>{item.date ? `${formatDate(item.date)} · ` : ''}{item.venue || 'Venue to be decided'}{item.dressCode ? ` · Dress: ${item.dressCode}` : ''}{item.description ? ` · ${item.description}` : ''}</small>
        <div className="fn-meta"><span className={`pill ${item.audience === 'selected' ? 'Pending' : 'Confirmed'}`}>{item.audience === 'selected' ? `Selected · ${invited.length}` : 'Everyone'}</span><span className="muted tiny">{invited.length} invited · {coming} attending</span>{safeUrl(item.mapUrl) && <a className="linkbtn tiny" href={safeUrl(item.mapUrl)} target="_blank" rel="noreferrer">Map ↗</a>}</div></div></div><div><button className="iconbtn" onClick={() => onEdit(item)} title="Edit">✎</button><button className="iconbtn" onClick={() => onDelete(item)} title="Delete">×</button></div></div>; })}
    {!items.length && <p className="muted small">No functions yet. Add your first one — for example Haldi, Mehendi or the Wedding ceremony.</p>}
  </div>;
}
function Updates({ event, onAdd, onDelete }) {
  return <div className="panel"><div className="panelhead"><div><h3>Live updates</h3><span className="muted small">Visible on the guest page</span></div><button className="btn primary" onClick={onAdd}>＋ Post an update</button></div>
    {[...(event.updates || [])].reverse().map((item) => <div className="guestrow" key={item.id}><div className="update-grow"><Announcement item={item} /></div><button className="iconbtn" onClick={() => onDelete(item)} title="Remove update">×</button></div>)}
    {!event.updates?.length && <p className="muted small">No announcements yet. Post a note when guests need to know something.</p>}
  </div>;
}
function TaskBoard({ event, onAdd, onEdit, onDelete, onToggle, onChecklist }) {
  const [filter, setFilter] = useState('Open');
  const tasks = [...(event.tasks || [])].filter((task) => filter === 'All' || (filter === 'Open' ? task.status !== 'Done' : task.status === 'Done')).sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
  const open = (event.tasks || []).filter((task) => task.status !== 'Done').length;
  return <div className="panel"><div className="panelhead"><div><h3>Planning tasks</h3><span className="muted small">{open} open · Assign owners and due dates</span></div><div className="detail-actions"><Btn className="btn outline" onClick={onChecklist} busyText="Adding tasks…">✦ Wedding checklist</Btn><button className="btn primary" onClick={onAdd}>＋ Add task</button></div></div>
    <div className="tabs task-filters">{['Open', 'Done', 'All'].map((option) => <button className={`daytab ${filter === option ? 'active' : ''}`} key={option} onClick={() => setFilter(option)}>{option}</button>)}</div>
    {tasks.map((task) => <div className={`task-row ${task.status === 'Done' ? 'task-done' : ''}`} key={task.id}><button className={`task-check ${task.status === 'Done' ? 'checked' : ''}`} onClick={() => onToggle(task)} aria-label={task.status === 'Done' ? 'Reopen task' : 'Complete task'}>{task.status === 'Done' ? '✓' : ''}</button><div className="task-copy"><b>{task.title}</b><small>{[task.category, task.owner ? `Owner: ${task.owner}` : '', task.dueDate ? `Due ${formatDate(task.dueDate)}` : ''].filter(Boolean).join(' · ')}</small></div><span className={`priority ${String(task.priority || 'Normal').toLowerCase()}`}>{task.priority || 'Normal'}</span><button className="iconbtn" onClick={() => onEdit(task)} title="Edit task">✎</button><button className="iconbtn" onClick={() => onDelete(task)} title="Delete task">×</button></div>)}
    {!tasks.length && <p className="muted small">{filter === 'Open' ? 'No open tasks. Add one to keep the planning moving.' : 'Nothing in this view yet.'}</p>}
  </div>;
}
function VendorsBudget({ event, onAddVendor, onEditVendor, onDeleteVendor, onAddExpense, onEditExpense, onDeleteExpense, onBudgetSave }) {
  const vendors = event.vendors || []; const expenses = event.expenses || [];
  const spent = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const paid = expenses.filter((expense) => expense.status === 'Paid').reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const budget = Number(event.budget || 0); const remaining = budget - spent;
  const money = (amount) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(amount || 0));
  const vendorName = (id) => vendors.find((vendor) => vendor.id === id)?.name || '';
  return <div className="vendorbudget-grid"><section className="panel budget-panel"><div className="panelhead"><div><h3>Budget overview</h3><span className="muted small">Track estimates, recorded costs, and payments</span></div></div>
    <form className="budget-form" onSubmit={onBudgetSave}><Field label="Target budget (₹)" name="budget" type="number" min="0" defaultValue={event.budget || 0} /><button className="btn outline">Save target</button></form>
    <div className="budget-numbers"><div><small>Recorded expenses</small><strong>{money(spent)}</strong></div><div><small>Paid</small><strong>{money(paid)}</strong></div><div><small>Remaining</small><strong className={remaining < 0 ? 'over-budget' : ''}>{money(remaining)}</strong></div></div>
    <div className="budget-track"><i style={{ width: `${budget ? Math.min(100, Math.round(spent / budget * 100)) : 0}%` }} /></div><div className="budget-foot">{budget ? `${Math.round(spent / budget * 100)}% of target used` : 'Set a target budget to see progress'}</div><CategoryBars expenses={expenses} money={money} />
    <div className="panelhead expense-heading"><div><h3>Expenses</h3><span className="muted small">{expenses.length} recorded</span></div><button className="btn primary" onClick={onAddExpense}>＋ Add expense</button></div>
    {expenses.map((expense) => <div className="expense-row" key={expense.id}><div><b>{expense.title}</b><small>{[expense.category, vendorName(expense.vendorId), expense.dueDate ? formatDate(expense.dueDate) : ''].filter(Boolean).join(' · ')}</small></div><strong>{money(expense.amount)}</strong><span className={`pill ${expense.status === 'Paid' ? 'Confirmed' : 'Pending'}`}>{expense.status || 'Planned'}</span><button className="iconbtn" onClick={() => onEditExpense(expense)} title="Edit expense">✎</button><button className="iconbtn" onClick={() => onDeleteExpense(expense)} title="Delete expense">×</button></div>)}
    {!expenses.length && <p className="muted small">Add expenses as you receive quotes and invoices.</p>}
  </section><section className="panel vendors-panel"><div className="panelhead"><div><h3>Vendors</h3><span className="muted small">Keep contacts and quotes together</span></div><button className="btn primary" onClick={onAddVendor}>＋ Add vendor</button></div>
    {vendors.map((vendor) => <div className="vendor-row" key={vendor.id}><div className="vendor-avatar">{initials(vendor.name)}</div><div className="vendor-copy"><b>{vendor.name}</b><small>{[vendor.category, vendor.contact, vendor.note].filter(Boolean).join(' · ')}</small></div><span className={`pill ${vendor.status === 'Booked' || vendor.status === 'Paid' ? 'Confirmed' : 'Pending'}`}>{vendor.status || 'Considering'}</span><button className="iconbtn" onClick={() => onEditVendor(vendor)} title="Edit vendor">✎</button><button className="iconbtn" onClick={() => onDeleteVendor(vendor)} title="Delete vendor">×</button><div className="vendor-quote">Quote {money(vendor.quoted)}{vendor.paid ? ` · Paid ${money(vendor.paid)}` : ''}</div></div>)}
    {!vendors.length && <p className="muted small">Add caterers, venues, decorators, photographers, and other vendors.</p>}
  </section></div>;
}
function GuestPageAdmin({ event, shareOrigin, onShare, onRefresh, onNotify, onFail }) {
  const guard = makeGuard(onFail);
  const downloadAll = async () => {
    const list = (event.memories || []).filter((m) => safeUrl(m.imageUrl)); if (!list.length) { onNotify('No photos to download yet'); return; }
    const { zipSync } = await import('fflate'); const files = {}; let skipped = 0;
    for (const [index, m] of list.entries()) {
      try { const response = await fetch(safeUrl(m.imageUrl)); if (!response.ok) throw new Error('bad'); const ext = (response.headers.get('content-type') || '').includes('png') ? 'png' : (response.headers.get('content-type') || '').includes('webp') ? 'webp' : 'jpg'; files[`${String(index + 1).padStart(3, '0')}-${m.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'guest'}.${ext}`] = new Uint8Array(await response.arrayBuffer()); }
      catch { skipped += 1; }
    }
    if (!Object.keys(files).length) throw new Error('Could not download the photos. Check your connection and try again.');
    await saveFile(new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }), `${event.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-photos.zip`);
    onNotify(skipped ? `Downloaded ${list.length - skipped} photos (${skipped} couldn’t be fetched)` : `Downloaded ${list.length} photos`);
  };
  const removeWish = guard(async (wish) => { if (!window.confirm(`Remove the message from ${wish.name}?`)) return; await erase(`/api/events/${event.id}/wishes/${wish.id}`); await onRefresh(); onNotify('Message removed'); });
  const removeMemory = guard(async (memory) => { if (!window.confirm(`Remove the photo from ${memory.name}?`)) return; await erase(`/api/events/${event.id}/memories/${memory.id}`); await onRefresh(); onNotify('Photo removed'); });
  const link = `${shareOrigin}/e/${event.shareToken}`;
  return <div className="panel"><div className="panelhead"><div><h3>Your guest page</h3><span className="muted small">A private, shareable event guide</span></div><button className="btn primary" onClick={onShare}>↗ Copy guest link</button></div>
    <p className="muted small">Guests can see your welcome message, itinerary, venue details, and live updates. Their guest list remains private.</p><div className="shareline"><input className="input" readOnly value={link} /><button className="btn outline" onClick={onShare}>Copy link</button><a className="btn light" target="_blank" rel="noreferrer" href={link}>Preview page</a><a className="btn light" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`You’re invited to ${event.name}. Your private guide: ${link}`)}`}>Share on WhatsApp</a></div>
    <hr className="rule" /><h3>Blessings from guests</h3><p className="muted small">Messages guests leave on the guest page. Remove anything you don’t want shown.</p>
    {[...(event.wishes || [])].reverse().map((wish) => <div className="guestrow" key={wish.id}><div className="update-grow"><b>{wish.name}</b><small>{wish.message}</small></div><button className="iconbtn" aria-label="Remove message" onClick={() => removeWish(wish)}>×</button></div>)}
    <hr className="rule" /><div className="panelhead"><h3>Photos from guests</h3><Btn className="btn outline" onClick={downloadAll} busyText="Preparing…" onError={onNotify}>⤓ Download all</Btn></div><p className="muted small">Photos guests shared on the guest page. Remove anything you don’t want shown.</p>
    <div className="memory-grid admin">{[...(event.memories || [])].reverse().map((m) => <div className="memory" key={m.id}>{safeUrl(m.imageUrl) && <img src={safeUrl(m.imageUrl)} alt={m.caption || `Photo by ${m.name}`} loading="lazy" />}<span>{m.name}</span><button className="iconbtn" aria-label="Remove photo" onClick={() => removeMemory(m)}>×</button></div>)}</div>
    {!(event.memories || []).length && <p className="muted small">No photos yet.</p>}
    {!(event.wishes || []).length && <p className="muted small">No messages yet — they’ll appear here once guests start writing.</p>}
  </div>;
}

const isEventDay = (event) => { const today = new Date().toLocaleDateString('en-CA'); return [event.date, ...(event.schedule || []).map((fn) => fn.date)].filter(Boolean).includes(today); };
const downloadUrl = async (url, filename) => {
  const blob = await (await fetch(url)).blob(); await saveFile(blob, filename);
};
/** The guest's own card: reply status, table, pickup and a QR entry pass. */
function PersonalCard({ me, event }) {
  const [qr, setQr] = useState(''); const [showQr, setShowQr] = useState(false);
  useEffect(() => { let live = true; if (showQr && me.code) import('qrcode').then(({ default: QR }) => QR.toDataURL(`MEHFIL:${me.code}`, { margin: 1, width: 360, color: { dark: '#1d2b24', light: '#ffffff' } })).then((url) => live && setQr(url)).catch(() => {}); return () => { live = false; }; }, [showQr, me.code]);
  const pickup = me.pickup;
  return <div className="me-card"><div className="me-top"><div><div className="eyebrow">Your invitation</div><b>Welcome, {me.name}</b></div><span className={`pill ${me.status}`}>{me.status}</span></div>
    <div className="me-facts"><span>{1 + (me.plusOnes || 0)} {1 + (me.plusOnes || 0) === 1 ? 'guest' : 'guests'}</span>{me.table && <span>{me.table}</span>}{me.checkedIn && <span>✓ Checked in</span>}</div>
    {pickup && <div className="me-pickup"><b>🚗 Your pickup</b><span>{[pickup.time, pickup.place].filter(Boolean).join(' · ')}</span><span>{[pickup.driver, pickup.vehicle].filter(Boolean).join(' · ')}{pickup.phone && <> · <a href={`tel:${pickup.phone}`}>{pickup.phone}</a></>}</span>{pickup.note && <small>{pickup.note}</small>}</div>}
    <button type="button" className="btn outline me-qr-btn" onClick={() => setShowQr((open) => !open)}>{showQr ? 'Hide entry pass' : '▣ Show entry pass'}</button>
    {showQr && <div className="me-qr">{qr ? <img src={qr} alt={`Entry pass for ${me.name}`} /> : <Spinner size={22} label="Preparing your pass" />}<small>Show this at the entrance for quick check-in{event.name ? ` · ${event.name}` : ''}</small></div>}
  </div>;
}
function GuestPage({ event, me, refreshMe, onRsvp }) {
  const [selectedDay, setSelectedDay] = useState('all');
  const [lookupMsg, setLookupMsg] = useState('');
  const mine = me?.schedule || null;
  const travelKey = `mehfil-travel-${event.shareToken}`;
  const [travelOpen, setTravelOpen] = useState(() => { try { return window.localStorage.getItem(travelKey) !== 'saved' && !window.sessionStorage.getItem(`${travelKey}-dismissed`); } catch { return true; } });
  const [travelState, setTravelState] = useState(() => { try { return window.localStorage.getItem(travelKey) === 'saved' ? 'Your travel plan has been shared with the hosts.' : ''; } catch { return ''; } });
  const [travelError, setTravelError] = useState('');
  const [travelSaving, setTravelSaving] = useState(false);
  const sharedTravel = Boolean(me?.travel && Object.values(me.travel).some(Boolean));
  useEffect(() => { if (sharedTravel) { setTravelOpen(false); setTravelState('Your travel plan has been shared with the hosts.'); } }, [sharedTravel]);
  const fullSchedule = mine ?? event.schedule ?? [];
  const dates = [...new Set(fullSchedule.map((item) => item.date).filter(Boolean))];
  const schedule = [...fullSchedule].filter((item) => selectedDay === 'all' || item.date === selectedDay).sort(sortSchedule);
  const deadline = /^\d{4}-\d{2}-\d{2}$/.test(event.settings?.rsvpDeadline || '') ? { left: Math.round((new Date(`${event.settings.rsvpDeadline}T23:59:59`) - new Date()) / 864e5 - 0.5) + 0 } : null;
  const liveDay = isEventDay(event) && event.settings?.allowPhotos !== false;
  const mapLink = safeUrl(event.mapUrl); const cover = safeUrl(event.cover); const latest = event.updates?.at(-1);
  const scrollTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  const submitTravel = async (formEvent) => {
    formEvent.preventDefault(); setTravelError(''); setTravelSaving(true);
    try { const saved = await send(`/api/public/${event.shareToken}/travel`, { ...formObject(formEvent.currentTarget), code: guestCode }); if (saved.code) saveGuestCode(saved.code); await refreshMe?.(); window.localStorage.setItem(travelKey, 'saved'); window.sessionStorage.removeItem(`${travelKey}-dismissed`); setTravelState('Your travel plan has been shared with the hosts.'); setTravelOpen(false); }
    catch (error) { setTravelError(error.message); }
    finally { setTravelSaving(false); }
  };
  const answerFn = async (fnId, answer) => {
    try { const result = await send(`/api/public/${event.shareToken}/function-rsvp`, { code: guestCode, responses: { [fnId]: answer } }); setLookupMsg('Thank you — your reply is saved ✓'); await refreshMe?.(); return result; }
    catch (error) { setLookupMsg(error.message); }
  };
  const deferTravel = () => { try { window.sessionStorage.setItem(`${travelKey}-dismissed`, '1'); } catch { /* Continue if session storage is unavailable. */ } setTravelOpen(false); };
  return <><div className="guest-page"><section className="guest-wrap app-enter"><div className="hero" style={{ background: `linear-gradient(100deg,${event.accent || '#31584a'}dd,${event.accent || '#31584a'}55),linear-gradient(130deg,#b19477,#d7c19f 53%,#ae8275)` }}>
      {cover && <img className="heroimg" src={cover} alt="" />}<Sparkles count={22} /><div className="heroinner"><div className="eyebrow">{event.welcome || 'With all our love,'}</div><h1>{event.hostNames || event.name}</h1><p>{event.hostNames ? event.name : 'We would love for you to join us.'}</p><div className="herodate">{formatDate(event.date)} &nbsp; · &nbsp; {event.location || 'Location details to follow'}</div><Countdown date={event.date} /><button className="btn hero-primary" onClick={() => scrollTo('rsvpbar')}>Kindly RSVP &nbsp;→</button><button className="btn hero-secondary" onClick={() => scrollTo('guestSchedule')}>Explore the celebration</button></div>
    </div>
    <UpNext event={event} schedule={fullSchedule} />
    <GuestNotify shareToken={event.shareToken} guestName={me?.name} code={me?.code} />
    {liveDay && <MemoriesWall event={event} me={me} live />}
    <div className="travel-cta"><div><b>Getting here and heading home?</b><span>{travelState || 'Share arrival and return dates so your hosts can help plan.'}</span></div><button className="btn outline" onClick={() => { setTravelError(''); setTravelOpen(true); }}>{sharedTravel ? 'Update travel plan →' : 'Share travel plan →'}</button></div>
    <div className="guestgrid"><section className="guestpanel" id="guestSchedule"><div className="eyebrow">The days ahead</div><h2>Celebrate with us</h2><div className="tabs"><button className={`daytab ${selectedDay === 'all' ? 'active' : ''}`} onClick={() => setSelectedDay('all')}>All celebrations</button>{dates.map((date) => <button className={`daytab ${selectedDay === date ? 'active' : ''}`} key={date} onClick={() => setSelectedDay(date)}>{formatDate(date)}</button>)}</div>
        {me ? <PersonalCard me={me} event={event} /> : <p className="muted tiny lookup-hint">Have a personal invitation link from your hosts? Open it to see your own functions, reply for each one, share photos and get your entry pass.</p>}{lookupMsg && <p className="muted tiny">{lookupMsg}</p>}
        {schedule.map((item, index) => <div className="guesttimeline" key={item.id} style={{ '--i': index }}><div className="guesttime">{item.time || ''}</div><div className="timelinepin" /><div><div className="guestactivity">{item.title}</div><div className="guestinfo">{item.venue || ''}{item.venue && item.dressCode ? ' · ' : ''}{item.dressCode || ''}{item.description && <><br />{item.description}</>}</div>{safeUrl(item.mapUrl) && <a className="linkbtn addcal" href={safeUrl(item.mapUrl)} target="_blank" rel="noreferrer">Directions ↗</a>}{me && <div className="fn-rsvp" role="group" aria-label={`Your reply for ${item.title}`}>{['Attending', 'Declined'].map((answer) => <button type="button" key={answer} className={`fn-btn ${me.responses[item.id] === answer ? `on ${answer}` : ''}`} onClick={() => answerFn(item.id, answer)}>{answer === 'Attending' ? '✓ Attending' : 'Can’t make it'}</button>)}</div>}{item.date && <button className="linkbtn addcal" onClick={() => calendarFile(event, item)}>＋ Add to calendar</button>}</div></div>)}{!schedule.length && <p className="muted small">The itinerary will be shared soon.</p>}
      </section><section className="guestpanel"><div className="eyebrow">A little note</div><h2>For our lovely guests</h2>{latest && <div className="guestannounce"><div className="announcetop"><span>✦ LIVE UPDATE</span><span>{new Date(latest.createdAt).toLocaleString()}</span></div>{safeUrl(latest.imageUrl) && <img className="update-photo" src={safeUrl(latest.imageUrl)} alt="" loading="lazy" />}<p><b>{latest.title}</b><br />{latest.message}</p></div>}
        <div className="infoitem"><div className="infoicon">⌖</div><div><b>{event.location || 'Venue details to follow'}</b><span>{mapLink && <><br /><a className="linkbtn" href={mapLink} target="_blank" rel="noreferrer">Get directions →</a></>}</span></div></div>
        {event.dressCode && <InfoItem icon="♧" title="Dress code" value={event.dressCode} />}{(event.contactName || event.contactPhone) && <InfoItem icon="♡" title="Need a hand?" value={<>{event.contactName}{event.contactPhone && <><br /><a href={`tel:${event.contactPhone}`}>{event.contactPhone}</a></>}</>} />}
        <InfoItem icon="✉" title="With love" value={event.welcome || 'We are so happy to celebrate with you.'} />
      </section></div>
    {deadline && <p className={`deadline-note ${deadline.left < 0 ? 'past' : ''}`}>{deadline.left < 0 ? 'The reply date has passed — please contact your hosts.' : deadline.left === 0 ? 'Please reply today.' : `Please reply by ${formatDate(event.settings.rsvpDeadline)} · ${deadline.left} day${deadline.left === 1 ? '' : 's'} left`}</p>}
    <div className="rsvpbar" id="rsvpbar"><div><h2>Will you join us?</h2><p>Let your hosts know so they can save your place.</p></div><div className="rsvpactions"><button className="btn primary" onClick={() => onRsvp(true)}>Joyfully accept ♡</button><button className="btn outline" onClick={() => onRsvp(false)}>Regretfully decline</button></div></div>{!liveDay && event.settings?.allowPhotos !== false && <MemoriesWall event={event} me={me} />}<WishesWall event={event} me={me} /><div className="footnote">Made with love on Mehfil</div>
  </section></div>{travelOpen && <TravelPopup me={me} onSubmit={submitTravel} onLater={deferTravel} error={travelError} saving={travelSaving} />}</>;
}
function TravelPopup({ me, onSubmit, onLater, error, saving }) {
  const t = me?.travel || {};
  return <div className="modalbg open travel-backdrop"><div className="modal travel-modal app-enter" role="dialog" aria-modal="true" aria-labelledby="travel-title"><div className="eyebrow">A note for your hosts</div><h2 id="travel-title">Tell us about your journey</h2><p>Arrival and return details help the hosts plan pickups and make your visit easier.</p><form onSubmit={onSubmit}>{me ? <input type="hidden" name="name" value={me.name} /> : <Field label="Your full name" name="name" placeholder="Name on the guest list" required />}<Field label="How many people are travelling with you?" name="peopleCount" type="number" defaultValue={me ? 1 + (me.plusOnes || 0) : 1} min="1" max="21" required /><div className="travel-fields"><Field label="Arrival date" name="arrivalDate" type="date" defaultValue={t.arrivalDate} required /><Field label="Arrival time" name="arrivalTime" type="time" defaultValue={t.arrivalTime} /></div><div className="travel-fields"><ModeField label="Arrival mode" name="arrivalMode" defaultValue={t.arrivalMode} required /><Field label="Airport or station" name="arrivalPlace" defaultValue={t.arrivalPlace} placeholder="e.g. Jaipur Airport" /></div><Field label="Flight or train number (optional)" name="serviceNumber" defaultValue={t.serviceNumber} placeholder="Please don’t enter a booking reference" /><hr className="rule" /><div className="travel-fields"><Field label="Return date" name="returnDate" type="date" defaultValue={t.returnDate} required /><Field label="Return time" name="returnTime" type="time" defaultValue={t.returnTime} /></div><div className="travel-fields"><ModeField label="Return mode" name="returnMode" defaultValue={t.returnMode} required /><Field label="Return airport or station" name="returnPlace" defaultValue={t.returnPlace} placeholder="Optional" /></div><p className="privacy-note">Your travel details are only shared with this event’s hosts. You can add them later if your plans aren’t set yet.</p>{error && <p className="form-error">{error}</p>}<div className="modalactions"><button type="button" className="btn outline" onClick={onLater}>I’ll add this later</button><button className="btn primary" disabled={saving}>{saving ? 'Saving…' : 'Share travel plan'}</button></div></form></div></div>;
}
function InfoItem({ icon, title, value }) { return <div className="infoitem"><div className="infoicon">{icon}</div><div><b>{title}</b><span>{value}</span></div></div>; }

function Modal({ kind, item, attending, event, me, onClose, onSubmit, onError }) {
  const title = kind === 'event' ? 'Create an event' : kind === 'guest' ? (item ? 'Edit guest' : 'Add a guest') : kind === 'schedule' ? (item ? 'Edit schedule item' : 'Add to the itinerary') : kind === 'update' ? 'Post a live update' : kind === 'task' ? (item ? 'Edit task' : 'Add a planning task') : kind === 'vendor' ? (item ? 'Edit vendor' : 'Add a vendor') : kind === 'expense' ? (item ? 'Edit expense' : 'Add an expense') : (attending ? 'We’re delighted!' : 'We’ll miss you');
  const description = kind === 'event' ? 'Start with a few details. You can customize everything later.' : kind === 'guest' ? (item ? 'Update their details and RSVP.' : 'Add someone to your celebration.') : kind === 'schedule' ? 'Guests will see this on their event guide.' : kind === 'update' ? 'This note appears on the guest event page.' : kind === 'task' ? 'Give the task an owner and a deadline.' : kind === 'vendor' ? 'Keep contact details, quotes, and status together.' : kind === 'expense' ? 'Record a quote, invoice, or payment.' : 'Tell your hosts who’s replying so they can update the guest list.';
  const [saving, setSaving] = useState(false);
  const submit = (formEvent) => { formEvent.preventDefault(); if (saving) return; setSaving(true); onSubmit(formObject(formEvent.currentTarget)).catch((error) => onError(error.message)).finally(() => setSaving(false)); };
  return <div className="modalbg open" onMouseDown={(eventValue) => eventValue.target === eventValue.currentTarget && onClose()}><div className="modal app-enter" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="eyebrow">Mehfil workspace</div><h2 id="modal-title">{title}</h2><p>{description}</p>
    <form onSubmit={submit}>
      {kind === 'event' && <><Field label="Event name" name="name" placeholder="e.g. Aanya & Karan’s wedding" required /><div className="field"><label>Event type</label><select name="type" className="select" defaultValue="Wedding">{['Wedding', 'Birthday', 'Engagement', 'Anniversary', 'Family gathering', 'Corporate event', 'Other celebration'].map((type) => <option key={type}>{type}</option>)}</select></div><Field label="Date" name="date" type="date" /><Field label="Location" name="location" placeholder="City or venue" /></>}
      {kind === 'guest' && <><Field label="Guest name" name="name" defaultValue={item?.name} placeholder="Full name" required /><Field label="Family or group" name="group" defaultValue={item?.group} placeholder="e.g. Bride’s family" /><Field label="Email or phone" name="contact" defaultValue={item?.contact} placeholder="Optional contact details" /><Field label="Additional guests" name="plusOnes" type="number" defaultValue={item?.plusOnes || 0} min="0" /><Field label="Dietary requirements" name="dietary" defaultValue={item?.dietary} placeholder="Optional" /><Field label="Table / seating" name="tableName" defaultValue={item?.tableName} placeholder="e.g. Table 4" /><div className="field"><label>RSVP status</label><select name="status" className="select" defaultValue={item?.status || 'Pending'}><option>Pending</option><option>Confirmed</option><option>Declined</option></select></div><Field label="Private note" name="note" defaultValue={item?.note} placeholder="Admin only" /><hr className="rule" /><h3>Travel plan · admin only</h3><Field label="Arrival date" name="arrivalDate" type="date" defaultValue={item?.travel?.arrivalDate} /><Field label="Arrival time" name="arrivalTime" type="time" defaultValue={item?.travel?.arrivalTime} /><ModeField label="Arrival mode" name="arrivalMode" defaultValue={item?.travel?.arrivalMode} /><Field label="Airport or station" name="arrivalPlace" defaultValue={item?.travel?.arrivalPlace} /><Field label="Flight or train number" name="serviceNumber" defaultValue={item?.travel?.serviceNumber} /><Field label="Return date" name="returnDate" type="date" defaultValue={item?.travel?.returnDate} /><Field label="Return time" name="returnTime" type="time" defaultValue={item?.travel?.returnTime} /><ModeField label="Return mode" name="returnMode" defaultValue={item?.travel?.returnMode} /><Field label="Return airport or station" name="returnPlace" defaultValue={item?.travel?.returnPlace} /></>}
      {kind === 'schedule' && <><Field label="Function or activity" name="title" defaultValue={item?.title} placeholder="e.g. Mehndi in the garden" required /><Field label="Date" name="date" type="date" defaultValue={item?.date || event?.date} /><Field label="Time" name="time" defaultValue={item?.time} placeholder="e.g. 4:30 PM" /><Field label="Venue / location" name="venue" defaultValue={item?.venue} placeholder="e.g. Garden Courtyard, Samode Palace" /><Field label="Map link (optional)" name="mapUrl" type="url" defaultValue={item?.mapUrl} placeholder="https://maps.google.com/…" /><AudiencePicker event={event} item={item} /><Field label="Dress code" name="dressCode" defaultValue={item?.dressCode} placeholder="Optional" /><Field label="Notes" name="description" defaultValue={item?.description} placeholder="Optional details" /></>}
      {kind === 'update' && <><Field label="Headline" name="title" placeholder="e.g. Venue update" required /><PhotoField label="Photo (optional)" name="imageUrl" eventId={event?.id} onError={onError} /><TextField label="Message for guests" name="message" rows={4} placeholder="Write your update…" required /><label className="checkbox-label"><input name="notify" type="checkbox" defaultChecked /> Send a notification with sound to guests who turned them on</label></>}
      {kind === 'task' && <><Field label="Task" name="title" defaultValue={item?.title} placeholder="e.g. Confirm the florist" required /><Field label="Category" name="category" defaultValue={item?.category} placeholder="e.g. Decor" /><Field label="Owner" name="owner" defaultValue={item?.owner} placeholder="Who is handling this?" /><Field label="Due date" name="dueDate" type="date" defaultValue={item?.dueDate} /><div className="field"><label>Priority</label><select className="select" name="priority" defaultValue={item?.priority || 'Normal'}><option>Low</option><option>Normal</option><option>High</option></select></div><div className="field"><label>Status</label><select className="select" name="status" defaultValue={item?.status || 'To do'}><option>To do</option><option>In progress</option><option>Done</option></select></div><Field label="Notes" name="note" defaultValue={item?.note} placeholder="Optional" /></>}
      {kind === 'vendor' && <><Field label="Vendor or business name" name="name" defaultValue={item?.name} placeholder="e.g. Marigold Events" required /><Field label="Category" name="category" defaultValue={item?.category} placeholder="Venue, catering, decor…" /><Field label="Contact details" name="contact" defaultValue={item?.contact} placeholder="Phone or email" /><div className="field"><label>Status</label><select className="select" name="status" defaultValue={item?.status || 'Considering'}><option>Considering</option><option>Contacted</option><option>Booked</option><option>Paid</option><option>Cancelled</option></select></div><Field label="Quote (₹)" name="quoted" type="number" min="0" defaultValue={item?.quoted || 0} /><Field label="Paid to vendor (₹)" name="paid" type="number" min="0" defaultValue={item?.paid || 0} /><Field label="Notes" name="note" defaultValue={item?.note} placeholder="Contract details, follow-up…" /></>}
      {kind === 'expense' && <><Field label="Expense name" name="title" defaultValue={item?.title} placeholder="e.g. Floral advance" required /><Field label="Category" name="category" defaultValue={item?.category} placeholder="Venue, food, decor…" /><Field label="Amount (₹)" name="amount" type="number" min="0" defaultValue={item?.amount || 0} required /><div className="field"><label>Vendor</label><select className="select" name="vendorId" defaultValue={item?.vendorId || ''}><option value="">No linked vendor</option>{(event?.vendors || []).map((vendor) => <option value={vendor.id} key={vendor.id}>{vendor.name}</option>)}</select></div><div className="field"><label>Payment status</label><select className="select" name="status" defaultValue={item?.status || 'Planned'}><option>Planned</option><option>Due</option><option>Paid</option></select></div><Field label="Due date" name="dueDate" type="date" defaultValue={item?.dueDate} /><Field label="Notes" name="note" defaultValue={item?.note} placeholder="Invoice or payment details" /></>}
      {kind === 'rsvp' && <>{me ? <p className="muted small">Replying as <b>{me.name}</b></p> : <Field label="Your name" name="name" placeholder="First and last name" required />}<Field label="Number attending (including you)" name="guestCount" type="number" defaultValue={me ? 1 + (me.plusOnes || 0) : 1} min="1" max="21" required /><Field label="Dietary requirements" name="dietary" placeholder="Optional" /><Field label="A note (optional)" name="note" placeholder="A message for your hosts" /></>}
      <div className="modalactions"><button type="button" className="btn outline" onClick={onClose}>Cancel</button><button className="btn primary is-busy-able" disabled={saving} aria-busy={saving}>{saving && <Spinner size={14} />}{kind === 'event' ? 'Create celebration' : kind === 'guest' ? (item ? 'Save guest' : 'Add to guest list') : kind === 'schedule' ? 'Save itinerary' : kind === 'update' ? 'Post update' : 'Send RSVP'}</button></div>
    </form></div></div>;
}
function Field({ label, name, type = 'text', defaultValue, placeholder, required, minLength, min, max }) { return <div className="field"><label htmlFor={name}>{label}</label><input className="input" id={name} name={name} type={type} defaultValue={defaultValue ?? ''} placeholder={placeholder} required={required} minLength={minLength} min={min} max={max} /></div>; }
function ModeField({ label, name, defaultValue, required }) { return <div className="field"><label htmlFor={name}>{label}</label><select className="select" id={name} name={name} defaultValue={defaultValue || ''} required={required}><option value="">Select mode</option><option>Flight</option><option>Train</option><option>Car</option><option>Bus</option><option>Other</option><option>Not decided</option></select></div>; }
function TextField({ label, name, defaultValue, placeholder, rows = 3, required }) { return <div className="field"><label htmlFor={name}>{label}</label><textarea className="textarea" id={name} name={name} rows={rows} defaultValue={defaultValue ?? ''} placeholder={placeholder} required={required} /></div>; }
function Toast({ message, retry, onDismiss }) {
  return <div className={`toast ${message ? 'show' : ''} ${retry ? 'has-retry' : ''}`} role="status" aria-live="polite"><span>{message}</span>{retry && <button type="button" className="toast-retry" onClick={() => { onDismiss?.(); retry(); }}>Retry</button>}</div>;
}

createRoot(document.getElementById('root')).render(<App />);
