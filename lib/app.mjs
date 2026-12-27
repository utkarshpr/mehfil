import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { createStore, pick, pickEvent, newCode } from './store.mjs';
import { memoryHit, durableHit, clientId, waitText } from './ratelimit.mjs';
import { applyFnRsvp, weddingChecklist, cleanWish, cleanPickup, guestByCode, planReminders, parseQr } from './logic.mjs';
import { pushEnabled, publicKey, sendToAll, cleanSubscription, clip } from './push.mjs';
import os from 'node:os';

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;
const ready = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY);
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false }, realtime: { transport: ws } }; // ws: Node < 22 has no built-in WebSocket
const admin = !ready ? null : createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, clientOptions); // data + user management (server only)
const authClient = () => createClient(SUPABASE_URL, SUPABASE_ANON_KEY, clientOptions); // sign-in / token checks
const store = ready ? createStore(admin) : null;
const { saveEvent, removeEvent, saveItem, removeItem, saveAll } = store || {};
// All data lives in Supabase tables (see supabase/schema.sql). The API is stateless: each request loads only
// what it needs from Supabase, so it runs the same on a long-lived Node server and on serverless (Vercel).
// Push notifications must never break the action that triggered them, and must not hold the response for long.
const vapidSubject = req => { const s = process.env.VAPID_SUBJECT || process.env.PUBLIC_URL || `https://${req.headers['x-forwarded-host'] || req.headers.host}`; return /^(https:|mailto:)/.test(s) ? s : 'https://localhost'; };
const notifyAudience = async (req, eventId, audience, payload) => {
  if (audience === 'team') await store.addActivity(eventId, clip(payload.body, 200)); // feed first: it works without push keys
  if (!pushEnabled()) return 0;
  try {
    const subs = audience === 'guest' ? await store.guestSubs(eventId) : await store.teamSubs(eventId); if (!subs.length) return 0;
    const result = await Promise.race([sendToAll(subs, payload, { subject: vapidSubject(req) }), new Promise(resolve => setTimeout(() => resolve({ sent: 0, gone: [] }), 4500))]);
    if (result.gone.length) await store.dropSubscriptions(result.gone);
    return result.sent;
  } catch (error) { console.error('push failed:', error.message); return 0; }
};
const uploadPhoto = async (eventId, dataUrl, maxBytes) => {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'Please choose a JPG, PNG or WebP photo.' };
  const bytes = Buffer.from(m[2], 'base64'); if (bytes.length > maxBytes) return { error: `That photo is too large (max ${Math.round(maxBytes / 1048576)} MB).` };
  await ensureBucket();
  const filePath = `${eventId}/${token()}.${m[1] === 'image/png' ? 'png' : m[1] === 'image/webp' ? 'webp' : 'jpg'}`;
  const up = await admin.storage.from(PHOTO_BUCKET).upload(filePath, bytes, { contentType: m[1], cacheControl: '31536000' }); if (up.error) throw up.error;
  return { url: admin.storage.from(PHOTO_BUCKET).getPublicUrl(filePath).data.publicUrl };
};
const PHOTO_BUCKET = 'event-photos'; let bucketReady = false;
const ensureBucket = async () => { // public bucket: guests need to see photos; file names are random and unguessable
  if (bucketReady) return;
  const { error } = await admin.storage.createBucket(PHOTO_BUCKET, { public: true, fileSizeLimit: 3 * 1024 * 1024, allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'] });
  if (error && !/already exists|duplicate/i.test(error.message)) throw error; bucketReady = true;
};
const id = () => randomBytes(12).toString('hex');
const token = () => randomBytes(24).toString('base64url');
const json = (res, status, data, extra = {}) => {
  const cookiesOut = res.cookiesOut?.length ? { 'Set-Cookie': res.cookiesOut } : {};
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...cookiesOut, ...extra });
  res.end(JSON.stringify(data));
};
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(x => x.trim().split('=').map(decodeURIComponent)).filter(x => x.length === 2));
const readBody = (req, limit = 1_000_000) => new Promise((resolve, reject) => {
  if (req.body !== undefined && req.body !== null) { // already parsed by the platform (Vercel)
    try { const b = req.body; return resolve(typeof b === 'string' ? (b ? JSON.parse(b) : {}) : Buffer.isBuffer(b) ? (b.length ? JSON.parse(b.toString('utf8')) : {}) : b); } catch { return reject(new Error('Invalid JSON')); }
  }
  let data = ''; req.on('data', chunk => { data += chunk; if (data.length > limit) { reject(new Error('Request is too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Invalid JSON')); } }); req.on('error', reject);
});
// Guests see only functions open to everyone; private ones (audience = selected) appear after they look themselves up by name.
const openFunction = fn => (fn.audience || 'all') !== 'selected';
const publicFunction = ({ guestIds, ...fn }) => fn;
const safeEvent = ({ guests, tasks, vendors, expenses, budget, schedule = [], memories = [], ...event }) => ({ ...event, memories: memories.slice(-48), schedule: schedule.filter(openFunction).map(publicFunction), hasPrivateFunctions: schedule.some(fn => !openFunction(fn)) });
// Normalise function fields coming from the client.
const cleanFunction = fn => {
  if ('audience' in fn) fn.audience = fn.audience === 'selected' ? 'selected' : 'all';
  if ('guestIds' in fn) { let ids = fn.guestIds; if (typeof ids === 'string') { try { ids = JSON.parse(ids); } catch { ids = []; } } fn.guestIds = Array.isArray(ids) ? [...new Set(ids.filter(x => typeof x === 'string').slice(0, 5000))] : []; }
  if ('mapUrl' in fn) fn.mapUrl = String(fn.mapUrl || '').slice(0, 500);
  return fn;
};
// What a guest sees about themselves once they open their personal link (never other guests' data).
const guestView = (event, guest) => ({
  found: true, name: guest.name, status: guest.status, responses: guest.fnRsvp || {}, plusOnes: guest.plusOnes || 0, table: guest.tableName || '',
  travel: guest.travel || null, pickup: guest.pickup || null, checkedIn: Boolean(guest.checkedIn), code: guest.inviteCode,
  schedule: event.schedule.filter(fn => openFunction(fn) || (fn.guestIds || []).includes(guest.id)).map(publicFunction),
});
const cleanGuest = g => { delete g.inviteCode; if ('pickup' in g) g.pickup = cleanPickup(g.pickup); return g; };
// Guests created before personal links existed get a code the first time the host opens the event.
const ensureCodes = async (events) => {
  for (const event of events) { const missing = (event.guests || []).filter(g => !g.inviteCode); if (missing.length) { missing.forEach(g => { g.inviteCode = newCode(); }); await store.saveMany('guests', event.id, missing); } }
  return events;
};
const lanAddress = Object.values(os.networkInterfaces()).flat().find(x => x && x.family === 'IPv4' && !x.internal)?.address || '127.0.0.1';
const cookieOpts = res => `HttpOnly; SameSite=Strict; Path=/${res.secure ? '; Secure' : ''}`;
const setAuthCookies = (res, session) => {
  res.cookiesOut = [
    `mehfil_session=${encodeURIComponent(session.access_token)}; ${cookieOpts(res)}; Max-Age=1209600`,
    `mehfil_refresh=${encodeURIComponent(session.refresh_token)}; ${cookieOpts(res)}; Max-Age=1209600`,
  ];
};
const clearAuthCookies = res => { res.cookiesOut = ['mehfil_session', 'mehfil_refresh'].map(n => `${n}=; ${cookieOpts(res)}; Max-Age=0`); };
const ROLES = ['owner', 'member']; // workspace roles set in Supabase app_metadata (users cannot edit this themselves)
const ownerOf = user => user && ROLES.includes(user.app_metadata?.role) ? { id: user.id, name: user.user_metadata?.name || '', email: user.email, role: user.app_metadata.role } : null;
// Returns the signed-in owner (verified by Supabase Auth), refreshing an expired access token if needed.
const getAdmin = async (req, res) => {
  const { mehfil_session: access, mehfil_refresh: refresh } = cookies(req);
  if (access) { const { data } = await authClient().auth.getUser(access); const owner = ownerOf(data?.user); if (owner) return owner; }
  if (refresh) {
    const { data } = await authClient().auth.refreshSession({ refresh_token: refresh });
    const owner = ownerOf(data?.user);
    if (owner && data.session) { setAuthCookies(res, data.session); return owner; }
  }
  return null;
};
const findOwner = async () => {
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const owner = data.users.find(u => u.app_metadata?.role === 'owner');
    if (owner) return owner;
    if (data.users.length < 200) return null;
  }
};
const findUserByEmail = async email => {
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find(u => (u.email || '').toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
};
const requireAdmin = async (req, res) => { const owner = await getAdmin(req, res); if (!owner) { json(res, 401, { error: 'Sign in to continue.' }); return null; } return owner; };
const notFound = res => json(res, 404, { error: 'Not found.' });

// Public guest pages load by share token. Signed-in routes load after the user is identified (see handleApi).
const loadFor = async (route) => {
  const pub = route.match(/^\/api\/public\/([a-zA-Z0-9_-]+)/); return pub ? store.load({ shareToken: pub[1] }) : [];
};

/** Handles every /api/* request. Works with Node's http server and Vercel functions. */
export async function handleApi(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  // On Vercel, /api/* is rewritten to the single function with the original path in ?path=
  const viaRewrite = url.searchParams.get('path');
  const route = (url.pathname === '/api' || url.pathname === '/api/index') && viaRewrite !== null ? `/api/${viaRewrite.replace(/^\/+/, '')}` : url.pathname;
  res.secure = (req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https';
  try {
    if (!ready) return json(res, 500, { error: 'Server is missing Supabase settings (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY).' });
    const db = { events: await loadFor(route) };
    // Returns true (after replying 429) when this caller has done too much. In-memory first, then a shared counter for sensitive actions.
    const limited = async (name, limit, windowMs, { durable = false, per = '' } = {}) => {
      const key = `${name}:${clientId(req)}${per}`; let r = memoryHit(key, limit, windowMs);
      if (r.ok && durable) r = await durableHit(admin, key, limit, windowMs);
      if (r.ok) return false;
      json(res, 429, { error: `Too many attempts. Please try again in ${waitText(r.retryAfter)}.` }, { 'Retry-After': String(r.retryAfter) }); return true;
    };
    const findEvent = idValue => db.events.find(event => event.id === idValue);
    // Signed-in user + an event they belong to (loaded into db). Sends 401/404/403 itself and returns null when not allowed.
    const openEvent = async (eventId, { ownerOnly = false } = {}) => {
      const me = await requireAdmin(req, res); if (!me) return null;
      const [role, events] = await Promise.all([store.roleOf(eventId, me.id), store.load({ id: eventId })]); // one round trip, not two
      if (!role) { notFound(res); return null; }
      if (ownerOnly && role !== 'owner') { json(res, 403, { error: 'Only the event owner can do that.' }); return null; }
      db.events = await ensureCodes(events); const event = findEvent(eventId); if (!event) { notFound(res); return null; }
      event.myRole = role; return { me, event, role };
    };
    if (route.startsWith('/api/')) {
      if (req.method === 'GET' && route === '/api/setup') return json(res, 200, { needsSetup: !(await findOwner()) });
      if (req.method === 'GET' && route === '/api/config') {
        const defaultOrigin = HOST === '0.0.0.0' ? `http://${lanAddress}:${PORT}` : `http://127.0.0.1:${PORT}`;
        const hosted = process.env.VERCEL ? `https://${req.headers['x-forwarded-host'] || req.headers.host}` : '';
        return json(res, 200, { shareOrigin: (process.env.PUBLIC_URL || hosted || defaultOrigin).replace(/\/+$/, '') });
      }
      if (req.method === 'POST' && route === '/api/setup') {
        if (await limited('setup', 6, 15 * 60000, { durable: true })) return;
        if (await findOwner()) return json(res, 409, { error: 'An admin account already exists.' });
        const body = await readBody(req); const email = String(body.email || '').trim().toLowerCase(); const password = String(body.password || ''); const name = String(body.name || '').trim();
        if (!name || !/^\S+@\S+\.\S+$/.test(email) || password.length < 10) return json(res, 400, { error: 'Add your name, a valid email, and a password with at least 10 characters.' });
        const existing = await findUserByEmail(email);
        if (existing) {
          // An account with this email already exists in Supabase but isn't the owner yet (e.g. an earlier attempt).
          // Adopt it, but only if the person proves they know its password.
          const proof = await authClient().auth.signInWithPassword({ email, password });
          if (proof.error) return json(res, 400, { error: 'This email already has an account, but that password doesn’t match it.\n\nEnter the password you used before, or use a different email.' });
          const promoted = await admin.auth.admin.updateUserById(existing.id, { app_metadata: { ...existing.app_metadata, role: 'owner' }, user_metadata: { ...existing.user_metadata, name } });
          if (promoted.error) return json(res, 400, { error: promoted.error.message });
        } else {
          const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name }, app_metadata: { role: 'owner' } });
          if (created.error) return json(res, 400, { error: created.error.message });
        }
        const signedIn = await authClient().auth.signInWithPassword({ email, password });
        if (signedIn.error) return json(res, 500, { error: 'Account created, but sign-in failed. Try signing in.' });
        setAuthCookies(res, signedIn.data.session); return json(res, 201, { admin: { name, email, role: 'owner' } });
      }
      if (req.method === 'POST' && route === '/api/login') {
        if (await limited('login', 10, 15 * 60000, { durable: true })) return;
        const body = await readBody(req);
        const { data, error } = await authClient().auth.signInWithPassword({ email: String(body.email || '').trim().toLowerCase(), password: String(body.password || '') });
        const owner = error ? null : ownerOf(data.user);
        if (!owner) return json(res, 401, { error: 'Email or password is incorrect.' });
        setAuthCookies(res, data.session); return json(res, 200, { admin: { name: owner.name, email: owner.email, role: owner.role } });
      }
      if (req.method === 'POST' && route === '/api/logout') { clearAuthCookies(res); return json(res, 200, { ok: true }); }
      if (req.method === 'GET' && route === '/api/me') { const owner = await getAdmin(req, res); return owner ? json(res, 200, { admin: { name: owner.name, email: owner.email, role: owner.role } }) : json(res, 401, { error: 'Sign in to continue.' }); }
      if (req.method === 'POST' && route === '/api/password') {
        const owner = await requireAdmin(req, res); if (!owner) return; const body = await readBody(req);
        const check = await authClient().auth.signInWithPassword({ email: owner.email, password: String(body.currentPassword || '') });
        if (check.error) return json(res, 400, { error: 'Current password is incorrect.' });
        if (String(body.newPassword || '').length < 10) return json(res, 400, { error: 'Use at least 10 characters for the new password.' });
        const updated = await admin.auth.admin.updateUserById(owner.id, { password: String(body.newPassword) });
        if (updated.error) return json(res, 400, { error: updated.error.message });
        return json(res, 200, { ok: true });
      }

      if (req.method === 'POST' && route === '/api/workspace/delete') {
        // Admin-only, irreversible: removes every event with all its data and every login's access (including this one).
        // The accounts themselves stay: the Supabase project may be shared with other apps that use them.
        const me = await requireAdmin(req, res); if (!me) return;
        if (me.role !== 'owner') return json(res, 403, { error: 'Only the workspace admin can delete the workspace.' });
        const body = await readBody(req);
        if (String(body.confirm || '').trim() !== 'DELETE') return json(res, 400, { error: 'Type DELETE to confirm.' });
        const proof = await authClient().auth.signInWithPassword({ email: me.email, password: String(body.password || '') });
        if (proof.error) return json(res, 400, { error: 'Password is incorrect.' });
        await store.removeAllEvents();
        for (let page = 1; ; page++) { // collect first, then delete, so paging isn't disturbed
          const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 }); if (error) throw error;
          for (const u of data.users.filter(ownerOf)) { const out = await admin.auth.admin.updateUserById(u.id, { app_metadata: { ...u.app_metadata, role: null } }); if (out.error) throw out.error; }
          if (data.users.length < 200) break;
        }
        clearAuthCookies(res); return json(res, 200, { ok: true });
      }

      const publicMatch = route.match(/^\/api\/public\/([a-zA-Z0-9_-]+)$/);
      if (publicMatch && req.method === 'GET') { const event = db.events.find(e => e.shareToken === publicMatch[1]); return event ? json(res, 200, safeEvent(event)) : notFound(res); }
      const identMatch = route.match(/^\/api\/public\/([a-zA-Z0-9_-]+)\/identify$/);
      if (identMatch && req.method === 'POST') {
        const event = db.events.find(e => e.shareToken === identMatch[1]); if (!event) return notFound(res);
        if (await limited('identify', 60, 10 * 60000)) return;
        const guest = guestByCode(event, (await readBody(req)).code);
        return json(res, 200, guest ? guestView(event, guest) : { found: false });
      }
      if (req.method === 'GET' && route === '/api/push/key') return json(res, 200, { enabled: pushEnabled(), publicKey: publicKey() });
      const subMatch = route.match(/^\/api\/public\/([a-zA-Z0-9_-]+)\/(subscribe|unsubscribe)$/);
      if (subMatch && req.method === 'POST') {
        const event = db.events.find(e => e.shareToken === subMatch[1]); if (!event) return notFound(res);
        const body = await readBody(req);
        if (subMatch[2] === 'unsubscribe') { await store.removeSubscription(String(body.endpoint || '')); return json(res, 200, { ok: true }); }
        const sub = cleanSubscription(body.subscription); if (!sub) return json(res, 400, { error: 'That notification subscription isn’t valid.' });
        if (await limited('subscribe', 20, 3600000)) return;
        const who = guestByCode(event, body.code);
        await store.addSubscription({ id: id(), ...sub, audience: 'guest', eventId: event.id, guestId: who?.id, guestName: who?.name || clip(body.name, 80) }); return json(res, 201, { ok: true });
      }
      if (route === '/api/push/team' && ['POST', 'DELETE'].includes(req.method)) {
        const me = await requireAdmin(req, res); if (!me) return; const body = await readBody(req);
        if (req.method === 'DELETE') { await store.removeSubscription(String(body.endpoint || '')); return json(res, 200, { ok: true }); }
        const sub = cleanSubscription(body.subscription); if (!sub) return json(res, 400, { error: 'That notification subscription isn’t valid.' });
        await store.addSubscription({ id: id(), ...sub, audience: 'team', userId: me.id }); return json(res, 201, { ok: true });
      }
      const fnRsvpMatch = route.match(/^\/api\/public\/([a-zA-Z0-9_-]+)\/function-rsvp$/);
      if (fnRsvpMatch && req.method === 'POST') {
        const event = db.events.find(e => e.shareToken === fnRsvpMatch[1]); if (!event) return notFound(res);
        if (await limited('fnrsvp', 40, 3600000)) return;
        const body = await readBody(req); const guest = guestByCode(event, body.code);
        if (!guest) return json(res, 403, { error: 'Please open your personal invitation link to reply. Ask your host to resend it if you can’t find it.' });
        if (!applyFnRsvp(event, guest, body.responses)) return json(res, 400, { error: 'Nothing to save — choose Attending or Can’t make it for a function you’re invited to.' });
        await saveItem('guests', event, guest);
        await notifyAudience(req, event.id, 'team', { title: event.name, body: `${guest.name} replied for ${Object.keys(body.responses || {}).length} function${Object.keys(body.responses || {}).length === 1 ? '' : 's'} — now ${guest.status}`, url: '/', tag: `fn-${guest.id}` });
        return json(res, 200, { ok: true, responses: guest.fnRsvp, status: guest.status });
      }
      const memoryMatch = route.match(/^\/api\/public\/([a-zA-Z0-9_-]+)\/memory$/);
      if (memoryMatch && req.method === 'POST') {
        const event = db.events.find(e => e.shareToken === memoryMatch[1]); if (!event) return notFound(res);
        const body = await readBody(req, 3_000_000); const who = guestByCode(event, body.code);
        if (!who) return json(res, 403, { error: 'Please open your personal invitation link to share photos.' });
        if (event.settings?.allowPhotos === false) return json(res, 403, { error: 'Photo sharing is turned off for this event.' });
        if (await limited('memory', 12, 3600000, { durable: true })) return;
        const name = clip(who.name, 80);
        if (event.memories.length >= 150) return json(res, 429, { error: 'The photo wall is full — thank you for sharing!' });
        const result = await uploadPhoto(event.id, body.dataUrl, 2 * 1024 * 1024); if (result.error) return json(res, 400, { error: result.error });
        const item = { id: id(), name, caption: clip(body.caption, 140), imageUrl: result.url, createdAt: new Date().toISOString() }; event.memories.push(item);
        await saveItem('memories', event, item);
        await notifyAudience(req, event.id, 'team', { title: event.name, body: `${name} shared a photo`, url: '/', tag: `memory-${item.id}` });
        return json(res, 201, { memory: item });
      }
      const wishMatch = route.match(/^\/api\/public\/([a-zA-Z0-9_-]+)\/wish$/);
      if (wishMatch && req.method === 'POST') {
        const event = db.events.find(e => e.shareToken === wishMatch[1]); if (!event) return notFound(res);
        if (await limited('wish', 5, 3600000, { durable: true })) return;
        const wishBody = await readBody(req); const wisher = guestByCode(event, wishBody.code); const wish = cleanWish(wisher ? { ...wishBody, name: wisher.name } : wishBody); if (!wish) return json(res, 400, { error: 'Please add your name and a message.' });
        if (event.wishes.length >= 300) return json(res, 429, { error: 'The wishes wall is full — thank you for the love!' });
        const item = { id: id(), ...wish, createdAt: new Date().toISOString() }; event.wishes.push(item);
        await saveItem('wishes', event, item);
        await notifyAudience(req, event.id, 'team', { title: event.name, body: `${item.name} left a blessing: “${clip(item.message, 80)}”`, url: '/', tag: `wish-${item.id}` });
        return json(res, 201, { wish: item });
      }
      const rsvpMatch = route.match(/^\/api\/public\/([a-zA-Z0-9_-]+)\/rsvp$/);
      if (rsvpMatch && req.method === 'POST') {
        const event = db.events.find(e => e.shareToken === rsvpMatch[1]); if (!event) return notFound(res);
        if (await limited('rsvp', 30, 3600000, { durable: true })) return;
        const body = await readBody(req); let guest = guestByCode(event, body.code); let created = false;
        if (!guest) {
          // Without a personal link, a name that is already on the list can't be used to change that person's reply.
          const name = String(body.name || '').trim().slice(0, 120); if (!name) return json(res, 400, { error: 'Please add your name.' });
          if (event.guests.some(g => g.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return json(res, 403, { error: 'That name is already on the guest list. Please open your personal invitation link to reply — ask your host to resend it.' });
          if (!event.settings?.allowSelfRsvp) return json(res, 403, { error: 'Please contact your host to update your RSVP.' });
          guest = { id: id(), name, group: 'Guest RSVP', contact: '', status: 'Pending', plusOnes: 0, checkedIn: false, dietary: '', note: '', inviteCode: newCode() }; event.guests.push(guest); created = true;
        }
        guest.status = body.attending ? 'Confirmed' : 'Declined';
        if ('guestCount' in body) guest.plusOnes = Math.max(0, Math.min(20, Number(body.guestCount || 1) - 1));
        if ('dietary' in body) guest.dietary = String(body.dietary || '').slice(0, 500);
        guest.updatedAt = new Date().toISOString(); guest.rsvpNote = String(body.note || '').slice(0, 500); await saveItem('guests', event, guest);
        await notifyAudience(req, event.id, 'team', { title: event.name, body: `${guest.name} ${guest.status === 'Confirmed' ? 'is coming 🎉' : 'can’t make it'}${guest.rsvpNote ? ` — “${clip(guest.rsvpNote, 60)}”` : ''}`, url: '/', tag: `rsvp-${guest.id}` });
        return json(res, 200, { ok: true, status: guest.status, code: created ? guest.inviteCode : undefined });
      }
      const travelMatch = route.match(/^\/api\/public\/([a-zA-Z0-9_-]+)\/travel$/);
      if (travelMatch && req.method === 'POST') {
        const event = db.events.find(e => e.shareToken === travelMatch[1]); if (!event) return notFound(res);
        if (await limited('travel', 20, 3600000)) return;
        const body = await readBody(req); let guest = guestByCode(event, body.code); let created = false;
        if (!guest) {
          const name = String(body.name || '').trim().slice(0, 120); if (!name) return json(res, 400, { error: 'Please add your name.' });
          if (event.guests.some(g => g.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return json(res, 403, { error: 'That name is already on the guest list. Please open your personal invitation link to share travel plans.' });
          if (!event.settings?.allowSelfRsvp) return json(res, 403, { error: 'Please contact your host to share your travel details.' });
          guest = { id: id(), name, group: 'Guest RSVP', contact: '', status: 'Pending', plusOnes: 0, dietary: '', note: '', checkedIn: false, inviteCode: newCode() }; event.guests.push(guest); created = true;
        }
        guest.plusOnes = Math.max(0, Math.min(20, Number(body.peopleCount || 1) - 1));
        guest.travel = {
          arrivalDate: String(body.arrivalDate || '').slice(0, 20), arrivalTime: String(body.arrivalTime || '').slice(0, 20),
          arrivalMode: String(body.arrivalMode || '').slice(0, 40), arrivalPlace: String(body.arrivalPlace || '').slice(0, 160),
          serviceNumber: String(body.serviceNumber || '').slice(0, 60), returnDate: String(body.returnDate || '').slice(0, 20),
          returnTime: String(body.returnTime || '').slice(0, 20), returnMode: String(body.returnMode || '').slice(0, 40),
          returnPlace: String(body.returnPlace || '').slice(0, 160),
        };
        guest.travelUpdatedAt = new Date().toISOString(); await saveItem('guests', event, guest);
        await notifyAudience(req, event.id, 'team', { title: event.name, body: `${guest.name} shared travel plans`, url: '/', tag: `travel-${guest.id}` });
        return json(res, 200, { ok: true, code: created ? guest.inviteCode : undefined });
      }
      const eventMatch = route.match(/^\/api\/events\/([a-f0-9]+)$/);
      const nestedMatch = route.match(/^\/api\/events\/([a-f0-9]+)\/(guests|schedule|updates|tasks|vendors|expenses|wishes|memories)(?:\/([a-f0-9]+))?$/);
      if (route === '/api/events' && req.method === 'GET') { const me = await requireAdmin(req, res); if (!me) return; return json(res, 200, { events: await ensureCodes(await store.load({ userId: me.id })) }); }
      if (route === '/api/events' && req.method === 'POST') {
        const me = await requireAdmin(req, res); if (!me) return; const body = await readBody(req); const name = String(body.name || '').trim(); if (!name) return json(res, 400, { error: 'Event name is required.' });
        const event = { id: id(), shareToken: token(), name, type: body.type || 'Wedding', date: body.date || '', location: body.location || '', hostNames: body.hostNames || '', welcome: body.welcome || 'We are so happy to celebrate with you.', cover: body.cover || '', accent: body.accent || '#31584a', dressCode: '', contactName: '', contactPhone: '', mapUrl: '', budget: 0, settings: { allowSelfRsvp: true }, guests: [], schedule: [], updates: [], tasks: [], vendors: [], expenses: [], createdAt: new Date().toISOString() };
        await saveEvent(event); await store.addMember(event.id, me, 'owner'); event.myRole = 'owner'; return json(res, 201, { event });
      }
      if (route === '/api/demo' && req.method === 'POST') {
        const me = await requireAdmin(req, res); if (!me) return;
        db.events = await store.load({ userId: me.id });
        let event = db.events.find(candidate => candidate.demo === true);
        if (!event) {
          event = {
            id: id(), shareToken: token(), demo: true, name: 'Aanya & Karan’s Wedding · Demo', type: 'Wedding', hostNames: 'Aanya & Karan',
            date: '2027-02-14', location: 'Samode Palace, Jaipur, Rajasthan', welcome: 'With all our love, we invite you to celebrate every little moment with us.',
            cover: '', accent: '#31584a', dressCode: 'Festive Indian · jewel tones encouraged', contactName: 'Meera (sample coordinator)', contactPhone: '',
            mapUrl: 'https://maps.google.com/?q=Samode+Palace+Jaipur', budget: 1800000, settings: { allowSelfRsvp: true },
            guests: [
              { id: id(), name: 'Meera Sharma', group: 'Bride’s family', contact: '', status: 'Confirmed', plusOnes: 1, dietary: 'Vegetarian', note: '', checkedIn: true, travel: { arrivalDate: '2027-02-12', arrivalTime: '15:40', arrivalMode: 'Flight', arrivalPlace: 'Jaipur International Airport', serviceNumber: 'Sample flight', returnDate: '2027-02-15', returnTime: '10:15', returnMode: 'Flight', returnPlace: 'Jaipur International Airport' } },
              { id: id(), name: 'Rohan Mehta', group: 'Groom’s family', contact: '', status: 'Confirmed', plusOnes: 0, dietary: '', note: '', checkedIn: false },
              { id: id(), name: 'Ishita Kapoor', group: 'Friends', contact: '', status: 'Pending', plusOnes: 1, dietary: '', note: 'Coming from Delhi', checkedIn: false },
              { id: id(), name: 'Dev Shah', group: 'Friends', contact: '', status: 'Confirmed', plusOnes: 0, dietary: 'Jain meal', note: '', checkedIn: false },
              { id: id(), name: 'Priya Iyer', group: 'Bride’s family', contact: '', status: 'Declined', plusOnes: 0, dietary: '', note: '', checkedIn: false },
            ],
            schedule: [
              { id: id(), date: '2027-02-12', time: '7:00 PM', title: 'Engagement Ceremony', venue: 'Sheesh Mahal · welcome drinks from 6:30 PM', dressCode: 'Indian festive', description: 'A warm evening to celebrate the beginning of forever.' },
              { id: id(), date: '2027-02-13', time: '10:30 AM', title: 'Haldi Celebration', venue: 'Garden Courtyard', dressCode: 'Yellow and sunshine colors', description: 'Turmeric, flowers, and a joyful family morning.' },
              { id: id(), date: '2027-02-13', time: '7:00 PM', title: 'Sangeet Night', venue: 'The Durbar Hall', dressCode: 'Jewel tones · dancing shoes encouraged', description: 'Dinner, music, and performances from both families.' },
              { id: id(), date: '2027-02-14', time: '4:00 PM', title: 'Wedding Ceremony', venue: 'Palace Gardens', dressCode: 'Traditional attire', description: 'The ceremony begins at sunset. Baraat departs at 3:30 PM.' },
              { id: id(), date: '2027-02-14', time: '8:00 PM', title: 'Wedding Reception', venue: 'The Grand Ballroom', dressCode: 'Formal festive', description: 'Join us for dinner and one last dance.' },
            ],
            updates: [{ id: id(), title: 'Welcome to our celebration', message: 'This is a sample announcement. Your live updates will appear here for guests.', createdAt: new Date().toISOString() }],
            tasks: [
              { id: id(), title: 'Confirm ceremony florals', category: 'Decor', owner: 'Meera', dueDate: '2027-01-20', priority: 'High', status: 'In progress', note: '' },
              { id: id(), title: 'Collect sangeet music', category: 'Entertainment', owner: 'Karan', dueDate: '2027-01-25', priority: 'Normal', status: 'To do', note: '' },
              { id: id(), title: 'Finalize guest menu', category: 'Catering', owner: 'Aanya', dueDate: '2027-01-28', priority: 'High', status: 'To do', note: '' },
              { id: id(), title: 'Book family shuttle', category: 'Travel', owner: 'Meera', dueDate: '2027-01-10', priority: 'Low', status: 'Done', note: '' },
            ],
            vendors: [
              { id: id(), name: 'Marigold & Co.', title: 'Marigold & Co.', category: 'Flowers and decor', contact: 'Sample vendor · +91 90000 00001', status: 'Booked', quoted: 240000, paid: 80000, note: 'Ceremony mandap and table flowers' },
              { id: id(), name: 'Rang Studio', title: 'Rang Studio', category: 'Photography', contact: 'Sample vendor · hello@example.test', status: 'Contacted', quoted: 165000, paid: 0, note: 'Photo and video coverage' },
              { id: id(), name: 'The Palace Kitchen', title: 'The Palace Kitchen', category: 'Catering', contact: 'Sample vendor · +91 90000 00002', status: 'Booked', quoted: 520000, paid: 150000, note: 'Dinner for all functions' },
            ],
            expenses: [
              { id: id(), title: 'Venue advance', category: 'Venue', amount: 300000, status: 'Paid', dueDate: '2026-12-10', vendorId: '', note: 'Sample entry' },
              { id: id(), title: 'Floral design advance', category: 'Decor', amount: 80000, status: 'Paid', dueDate: '2026-12-20', vendorId: '', note: 'Sample entry' },
              { id: id(), title: 'Photography deposit', category: 'Photography', amount: 45000, status: 'Due', dueDate: '2027-01-05', vendorId: '', note: 'Sample entry' },
            ], createdAt: new Date().toISOString(),
          };
          await saveAll(event); await store.addMember(event.id, me, 'owner'); event.myRole = 'owner';
        }
        return json(res, 200, { event });
      }
      const photoMatch = route.match(/^\/api\/events\/([a-f0-9]+)\/photo$/);
      if (photoMatch && req.method === 'POST') {
        const me = await requireAdmin(req, res); if (!me) return;
        if (!(await store.roleOf(photoMatch[1], me.id))) return notFound(res);
        const body = await readBody(req, 4_000_000);
        const result = await uploadPhoto(photoMatch[1], body.dataUrl, 3 * 1024 * 1024); if (result.error) return json(res, 400, { error: result.error });
        return json(res, 201, { url: result.url });
      }
      const checkinMatch = route.match(/^\/api\/events\/([a-f0-9]+)\/checkin$/);
      if (checkinMatch && req.method === 'POST') {
        const me = await requireAdmin(req, res); if (!me) return; if (!(await store.roleOf(checkinMatch[1], me.id))) return notFound(res);
        const body = await readBody(req); const code = parseQr(body.code); if (!code) return json(res, 400, { error: 'That doesn’t look like a Mehfil guest code.' });
        const guests = await store.getItems('guests', checkinMatch[1]); const guest = guests.find(g => g.inviteCode === code);
        if (!guest) return json(res, 404, { error: 'No guest found for that code.' });
        const already = Boolean(guest.checkedIn); if (!already) { await store.patchItem('guests', checkinMatch[1], guest.id, { checkedIn: true }); await store.addActivity(checkinMatch[1], `${guest.name} checked in`); }
        return json(res, 200, { already, guest: { id: guest.id, name: guest.name, group: guest.group || '', status: guest.status, party: 1 + (guest.plusOnes || 0), table: guest.tableName || '', dietary: guest.dietary || '' }, checkedIn: guests.filter(g => g.checkedIn || g.id === guest.id).length, total: guests.length });
      }
      const resetMatch = route.match(/^\/api\/events\/([a-f0-9]+)\/guests\/([a-f0-9]+)\/reset-link$/);
      if (resetMatch && req.method === 'POST') {
        const me = await requireAdmin(req, res); if (!me) return; if (!(await store.roleOf(resetMatch[1], me.id))) return notFound(res);
        const item = await store.patchItem('guests', resetMatch[1], resetMatch[2], { inviteCode: newCode() }); return item ? json(res, 200, { item }) : notFound(res);
      }
      const remindMatch = route.match(/^\/api\/events\/([a-f0-9]+)\/remind$/);
      if (remindMatch && req.method === 'POST') {
        const ctx = await openEvent(remindMatch[1]); if (!ctx) return; const { event } = ctx; const body = await readBody(req);
        const last = Date.parse(event.settings?.lastRemindAt || ''); if (last && Date.now() - last < 3 * 3600000) return json(res, 429, { error: 'You already sent a reminder in the last 3 hours. Please wait a little so guests aren’t over-notified.' });
        const { targets, without } = planReminders(event.guests, pushEnabled() ? await store.guestSubsDetailed(event.id) : []);
        const custom = clip(body.message, 140); const gone = []; let reached = 0;
        const sendOne = async ({ guest, subs }) => {
          const result = await sendToAll(subs, { title: event.name, body: custom || `${guest.name.split(' ')[0]}, we’d love to know if you can join us — please reply to your invitation.`, url: `/e/${event.shareToken}?g=${guest.inviteCode}`, tag: `remind-${guest.id}` }, { subject: vapidSubject(req) });
          gone.push(...result.gone); if (result.sent) reached += 1;
        };
        await Promise.race([Promise.all(targets.slice(0, 400).map(sendOne)), new Promise(resolve => setTimeout(resolve, 8000))]);
        if (gone.length) await store.dropSubscriptions(gone);
        if (reached) { event.settings = { ...event.settings, lastRemindAt: new Date().toISOString() }; await saveEvent(event); }
        return json(res, 200, { pending: event.guests.filter(g => g.status === 'Pending').length, reached, withoutPush: without.map(g => ({ id: g.id, name: g.name, contact: g.contact || '', code: g.inviteCode })) });
      }
      const activityMatch = route.match(/^\/api\/events\/([a-f0-9]+)\/activity$/);
      if (activityMatch && req.method === 'GET') {
        const me = await requireAdmin(req, res); if (!me) return; if (!(await store.roleOf(activityMatch[1], me.id))) return notFound(res);
        return json(res, 200, { activity: await store.listActivity(activityMatch[1]) });
      }
      const checklistMatch = route.match(/^\/api\/events\/([a-f0-9]+)\/checklist$/);
      if (checklistMatch && req.method === 'POST') {
        const ctx = await openEvent(checklistMatch[1]); if (!ctx) return; const { event } = ctx;
        const have = new Set(event.tasks.map(t => (t.title || '').toLowerCase()));
        const fresh = weddingChecklist(event.date).filter(t => !have.has(t.title.toLowerCase())).map(t => ({ id: id(), ...t }));
        await store.saveMany('tasks', event.id, fresh); return json(res, 201, { added: fresh.length });
      }
      const membersMatch = route.match(/^\/api\/events\/([a-f0-9]+)\/members(?:\/([0-9a-f-]{36}))?$/);
      if (membersMatch) {
        const ctx = await openEvent(membersMatch[1], { ownerOnly: req.method !== 'GET' }); if (!ctx) return; const { event } = ctx;
        if (req.method === 'GET') return json(res, 200, { members: await store.members(event.id) });
        if (req.method === 'POST' && !membersMatch[2]) {
          const body = await readBody(req); const email = String(body.email || '').trim().toLowerCase(); const name = String(body.name || '').trim(); const password = String(body.password || '');
          if (!/^\S+@\S+\.\S+$/.test(email)) return json(res, 400, { error: 'Enter a valid email address.' });
          let user = await findUserByEmail(email);
          if (!user) {
            if (!name || password.length < 10) return json(res, 400, { error: 'Add their name and a temporary password with at least 10 characters.' });
            const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name }, app_metadata: { role: 'member' } });
            if (created.error) return json(res, 400, { error: created.error.message }); user = created.data.user;
          } else if (!ownerOf(user)) return json(res, 400, { error: 'That email belongs to an account outside this workspace.' });
          await store.addMember(event.id, { id: user.id, email, name: name || user.user_metadata?.name || '' }, 'editor');
          return json(res, 201, { members: await store.members(event.id) });
        }
        if (req.method === 'DELETE' && membersMatch[2]) { await store.removeMember(event.id, membersMatch[2]); return json(res, 200, { members: await store.members(event.id) }); }
      }
      if (eventMatch) {
        const ctx = await openEvent(eventMatch[1], { ownerOnly: req.method === 'DELETE' }); if (!ctx) return; const { event } = ctx;
        if (req.method === 'GET') return json(res, 200, { event });
        if (req.method === 'PATCH') { const body = await readBody(req); Object.assign(event, pickEvent(body)); await saveEvent(event); return json(res, 200, { event }); }
        if (req.method === 'DELETE') { await removeEvent(event.id); return json(res, 200, { ok: true }); }
      }
      if (nestedMatch) {
        // Fast path: edits touch a single row, so we only check membership (1 query) instead of loading the whole event.
        const me = await requireAdmin(req, res); if (!me) return;
        const eventId = nestedMatch[1]; const collection = nestedMatch[2]; const itemId = nestedMatch[3];
        if (!(await store.roleOf(eventId, me.id))) return notFound(res);
        if (!itemId && req.method === 'GET') return json(res, 200, { [collection]: await store.getItems(collection, eventId) });
        if (!itemId && req.method === 'POST') {
          const body = await readBody(req); if (collection === 'guests' && !String(body.name || '').trim()) return json(res, 400, { error: 'Guest name is required.' });
          const item = collection === 'guests' ? { id: id(), name: String(body.name).trim(), group: body.group || '', contact: body.contact || '', status: body.status || 'Pending', plusOnes: Number(body.plusOnes || 0), dietary: body.dietary || '', note: body.note || '', travel: body.travel || null, checkedIn: false } : { id: id(), ...(collection === 'schedule' ? cleanFunction(pick(collection, body)) : pick(collection, body)), title: body.title || body.name || 'Untitled' }; await saveItem(collection, { id: eventId }, item);
          let notified = 0; // live updates can push a notification (with sound) to every guest who opted in
          if (collection === 'updates' && body.notify === true) {
            const basics = await store.eventBasics(eventId);
            if (basics) notified = await notifyAudience(req, eventId, 'guest', { title: basics.name, body: clip(`${item.title}${item.message ? ` — ${item.message}` : ''}`, 140), url: `/e/${basics.shareToken}`, tag: `update-${item.id}`, image: item.imageUrl || undefined });
          }
          return json(res, 201, { item, notified });
        }
        if (itemId && req.method === 'PATCH') { const body = await readBody(req); const item = await store.patchItem(collection, eventId, itemId, collection === 'schedule' ? cleanFunction(pick(collection, body)) : collection === 'guests' ? cleanGuest(pick(collection, body)) : pick(collection, body)); return item ? json(res, 200, { item }) : notFound(res); }
        if (itemId && req.method === 'DELETE') { await removeItem(collection, itemId, eventId); return json(res, 200, { ok: true }); }
      }
      return notFound(res);
    }
    return notFound(res);
  } catch (error) {
    console.error(error);
    const missingTable = ['PGRST205', '42P01', 'PGRST204', '42703'].includes(error?.code);
    if (!res.headersSent) json(res, 500, { error: missingTable ? 'Database tables are missing or outdated. Run supabase/schema.sql in the Supabase SQL editor, then try again.' : 'Something went wrong. Please try again.' }); else res.end();
  }
}
