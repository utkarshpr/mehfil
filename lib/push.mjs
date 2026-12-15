// Web Push helpers (VAPID). Notifications reach guests' phones and browsers even when Mehfil is closed.
import * as webpush from 'web-push';

export const pushEnabled = () => Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
export const publicKey = () => process.env.VAPID_PUBLIC_KEY || '';

let configuredFor = '';
const configure = (subject) => {
  if (configuredFor === subject) return;
  webpush.setVapidDetails(subject, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY); configuredFor = subject;
};

/** Send one payload to many subscriptions. Returns { sent, gone } where gone = endpoints the push service says are dead. */
export async function sendToAll(subs, payload, { subject, sender } = {}) {
  const send = sender || ((sub, body, opts) => { configure(subject); return webpush.sendNotification(sub, body, opts); });
  const body = JSON.stringify(payload); const gone = []; let sent = 0;
  const results = await Promise.allSettled(subs.map(s => send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 60 * 60 * 24, urgency: 'high', timeout: 5000 })));
  results.forEach((r, i) => { if (r.status === 'fulfilled') sent++; else if ([404, 410].includes(r.reason?.statusCode)) gone.push(subs[i].endpoint); });
  return { sent, gone };
}

/** A subscription object from the browser, validated and trimmed. Returns null if unusable. */
export function cleanSubscription(sub) {
  const endpoint = String(sub?.endpoint || ''); const p256dh = String(sub?.keys?.p256dh || ''); const auth = String(sub?.keys?.auth || '');
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || p256dh.length > 200 || !auth || auth.length > 100) return null;
  return { endpoint, p256dh, auth };
}

export const clip = (text, n) => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
