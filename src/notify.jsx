import React, { useEffect, useState } from 'react';
import { isNative } from './native.js';

// ---------- sound ----------
let audio;
export const unlockAudio = () => { try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { /* audio unavailable */ } };
['pointerdown', 'keydown', 'touchstart'].forEach((name) => window.addEventListener(name, unlockAudio, { passive: true }));
export const soundOn = () => { try { return window.localStorage.getItem('mehfil-sound') !== '0'; } catch { return true; } };
export const setSound = (on) => { try { window.localStorage.setItem('mehfil-sound', on ? '1' : '0'); } catch { /* storage unavailable */ } };
/** A short, soft three-note chime (browsers only allow sound after the person has tapped something on the page). */
export function playChime(force = false) {
  if (!force && !soundOn()) return; unlockAudio();
  if (!audio || audio.state !== 'running') return;
  const start = audio.currentTime;
  [[880, 0], [1318.5, 0.16], [1760, 0.32]].forEach(([freq, delay]) => {
    const osc = audio.createOscillator(); const gain = audio.createGain(); osc.type = 'sine'; osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, start + delay); gain.gain.linearRampToValueAtTime(0.18, start + delay + 0.02); gain.gain.exponentialRampToValueAtTime(0.0001, start + delay + 0.9);
    osc.connect(gain).connect(audio.destination); osc.start(start + delay); osc.stop(start + delay + 1);
  });
}

// ---------- push subscription ----------
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const keyBytes = (base64) => { const pad = '='.repeat((4 - (base64.length % 4)) % 4); const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
const api = async (url, method, body) => { const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const data = await res.json().catch(() => ({})); if (!res.ok) throw new Error(data.error || 'Something went wrong.'); return data; };

/** state: checking | unsupported | needs-install | blocked | off | on | busy */
export function usePush({ flagKey, subscribePath, unsubscribePath, method = 'POST', extra = {} }) {
  const [state, setState] = useState('checking'); const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    (async () => {
      if (!supported()) return live && setState('unsupported');
      const info = await api('/api/push/key', 'GET').catch(() => ({ enabled: false }));
      const reg = await navigator.serviceWorker.getRegistration();
      if (!info.enabled || !reg) return live && setState('unsupported');
      if (isIos() && !isStandalone()) return live && setState('needs-install');
      if (Notification.permission === 'denied') return live && setState('blocked');
      let flagged = false; try { flagged = window.localStorage.getItem(flagKey) === '1'; } catch { /* storage unavailable */ }
      const sub = await reg.pushManager.getSubscription();
      if (live) setState(flagged && sub && Notification.permission === 'granted' ? 'on' : 'off');
    })().catch(() => live && setState('unsupported'));
    return () => { live = false; };
  }, [flagKey]);
  const enable = async () => {
    setError(''); setState('busy'); unlockAudio();
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') { setState(permission === 'denied' ? 'blocked' : 'off'); return; }
      const reg = await navigator.serviceWorker.ready; const { publicKey } = await api('/api/push/key', 'GET');
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      await api(subscribePath, 'POST', { subscription: sub.toJSON(), ...extra });
      try { window.localStorage.setItem(flagKey, '1'); } catch { /* storage unavailable */ }
      setState('on'); playChime();
      reg.showNotification('Notifications are on 🔔', { body: 'You’ll hear a chime when there’s something new.', icon: '/icon-192.png', tag: 'mehfil-welcome' });
    } catch (e) { setError(e.message || 'Could not turn on notifications.'); setState('off'); }
  };
  const disable = async () => {
    setError('');
    try { const reg = await navigator.serviceWorker.getRegistration(); const sub = await reg?.pushManager.getSubscription(); if (sub) await api(unsubscribePath, method === 'DELETE' ? 'DELETE' : 'POST', { endpoint: sub.endpoint }); } catch { /* best effort */ }
    try { window.localStorage.removeItem(flagKey); } catch { /* storage unavailable */ }
    setState('off');
  };
  return { state, error, enable, disable };
}

function SoundToggle() {
  const [on, setOn] = useState(soundOn());
  return <label className="checkbox-label notify-sound"><input type="checkbox" checked={on} onChange={(e) => { setSound(e.target.checked); setOn(e.target.checked); if (e.target.checked) { unlockAudio(); playChime(true); } }} /> Play a sound when the page is open</label>;
}

function NotifyBody({ push, onText, offText }) {
  const { state, error, enable, disable } = push;
  if (isNative() || state === 'checking' || state === 'unsupported') return null;
  return <div className="notify-card" role="region" aria-label="Notifications">
    <div className="notify-icon" aria-hidden="true">{state === 'on' ? '🔔' : '🔕'}</div>
    <div className="notify-copy">
      {state === 'on' && <><b>{onText}</b><span>Notifications arrive with a sound, even when your phone is locked or Mehfil is closed.</span><SoundToggle /></>}
      {(state === 'off' || state === 'busy') && <><b>{offText}</b><span>Allow notifications to hear about it the moment it happens.</span></>}
      {state === 'blocked' && <><b>Notifications are blocked</b><span>Turn them on for this site in your browser or phone settings, then reload this page.</span></>}
      {state === 'needs-install' && <><b>Get notifications on iPhone</b><span>Tap Share, then <b>Add to Home Screen</b>, and open Mehfil from your Home Screen to turn them on.</span></>}
      {error && <span className="form-error" role="alert">{error}</span>}
    </div>
    {(state === 'off' || state === 'busy') && <button className="btn primary" onClick={enable} disabled={state === 'busy'}>{state === 'busy' ? 'Turning on…' : 'Turn on'}</button>}
    {state === 'on' && <button className="btn outline" onClick={disable}>Turn off</button>}
  </div>;
}

/** Guests: live updates from the hosts. */
export function GuestNotify({ shareToken, guestName, code }) {
  const push = usePush({ flagKey: `mehfil-push-${shareToken}`, subscribePath: `/api/public/${shareToken}/subscribe`, unsubscribePath: `/api/public/${shareToken}/unsubscribe`, extra: { name: guestName || '', code: code || '' } });
  return <NotifyBody push={push} onText="Live updates are on" offText="Get live updates from the hosts" />;
}
/** Hosts and team: RSVPs, replies and blessings. */
export function TeamNotify() {
  const push = usePush({ flagKey: 'mehfil-push-team', subscribePath: '/api/push/team', unsubscribePath: '/api/push/team', method: 'DELETE' });
  return <NotifyBody push={push} onText="Alerts are on for this device" offText="Get alerts for RSVPs and blessings" />;
}
