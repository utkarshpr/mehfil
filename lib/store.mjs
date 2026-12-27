import { randomBytes } from 'node:crypto';
// Supabase table mapping. Each celebration is a row in `events`; its guests, schedule,
// updates, tasks, vendors and expenses are rows in their own tables (event_id → events.id).
// Field spec: camelCase API field → [column, type]. Types: text, int, num, bool, json, ts.
const EVENT_FIELDS = {
  name: ['name', 'text'], type: ['type', 'text'], date: ['date', 'text'], location: ['location', 'text'],
  hostNames: ['host_names', 'text'], welcome: ['welcome', 'text'], cover: ['cover', 'text'], accent: ['accent', 'text'],
  dressCode: ['dress_code', 'text'], contactName: ['contact_name', 'text'], contactPhone: ['contact_phone', 'text'],
  mapUrl: ['map_url', 'text'], budget: ['budget', 'num'], settings: ['settings', 'json'], demo: ['demo', 'bool'],
};
export const EVENT_EDITABLE = ['name', 'type', 'date', 'location', 'hostNames', 'welcome', 'cover', 'accent', 'dressCode', 'contactName', 'contactPhone', 'mapUrl', 'settings', 'budget'];
export const COLLECTIONS = {
  guests: { table: 'mehfil_guests', fields: {
    name: ['name', 'text'], group: ['group_name', 'text'], contact: ['contact', 'text'], status: ['status', 'text'],
    plusOnes: ['plus_ones', 'int'], dietary: ['dietary', 'text'], note: ['note', 'text'], checkedIn: ['checked_in', 'bool'],
    travel: ['travel', 'json'], fnRsvp: ['fn_rsvp', 'json'], tableName: ['table_name', 'text'], inviteCode: ['invite_code', 'text'], pickup: ['pickup', 'json'], rsvpNote: ['rsvp_note', 'text'], updatedAt: ['rsvp_updated_at', 'ts'], travelUpdatedAt: ['travel_updated_at', 'ts'] } },
  schedule: { table: 'mehfil_schedule_items', fields: {
    date: ['date', 'text'], time: ['time', 'text'], title: ['title', 'text'], venue: ['venue', 'text'], dressCode: ['dress_code', 'text'], description: ['description', 'text'],
    mapUrl: ['map_url', 'text'], audience: ['audience', 'text'], guestIds: ['guest_ids', 'json'] } },
  updates: { table: 'mehfil_updates', fields: {
    title: ['title', 'text'], message: ['message', 'text'], imageUrl: ['image_url', 'text'], createdAt: ['created_at', 'ts'] } },
  tasks: { table: 'mehfil_tasks', fields: {
    title: ['title', 'text'], category: ['category', 'text'], owner: ['owner', 'text'], dueDate: ['due_date', 'text'], priority: ['priority', 'text'], status: ['status', 'text'], note: ['note', 'text'] } },
  vendors: { table: 'mehfil_vendors', fields: {
    name: ['name', 'text'], title: ['title', 'text'], category: ['category', 'text'], contact: ['contact', 'text'], status: ['status', 'text'], quoted: ['quoted', 'num'], paid: ['paid', 'num'], note: ['note', 'text'] } },
  wishes: { table: 'mehfil_wishes', fields: {
    name: ['name', 'text'], message: ['message', 'text'], createdAt: ['created_at', 'ts'] } },
  memories: { table: 'mehfil_memories', fields: {
    name: ['name', 'text'], caption: ['caption', 'text'], imageUrl: ['image_url', 'text'], createdAt: ['created_at', 'ts'] } },
  expenses: { table: 'mehfil_expenses', fields: {
    title: ['title', 'text'], category: ['category', 'text'], amount: ['amount', 'num'], status: ['status', 'text'], dueDate: ['due_date', 'text'], vendorId: ['vendor_id', 'text'], note: ['note', 'text'] } },
};
const KINDS = Object.keys(COLLECTIONS);
/** A private, unguessable code for a guest's personal invitation link and QR. */
export const newCode = () => randomBytes(12).toString('base64url');

const coerce = (value, type) => {
  if (value === null || value === undefined) return type === 'json' ? null : undefined;
  if (type === 'int') return Math.trunc(Number(value)) || 0;
  if (type === 'num') return Number(value) || 0;
  if (type === 'bool') return Boolean(value);
  if (type === 'json') return value;
  if (type === 'ts') return value ? String(value) : undefined;
  return String(value);
};
const toRow = (fields, obj) => {
  const row = {};
  for (const [key, [col, type]] of Object.entries(fields)) { if (key in obj) { const v = coerce(obj[key], type); if (v !== undefined) row[col] = v; } }
  return row;
};
const fromRow = (fields, row, extra = {}) => {
  const obj = { id: row.id, ...extra };
  for (const [key, [col]] of Object.entries(fields)) if (row[col] !== null && row[col] !== undefined) obj[key] = row[col];
  return obj;
};
/** Keep only the editable columns of a collection (or of the event) from a request body. */
export const pick = (kind, body) => Object.fromEntries(Object.keys(COLLECTIONS[kind].fields).filter(k => k in body).map(k => [k, body[k]]));
export const pickEvent = body => Object.fromEntries(EVENT_EDITABLE.filter(k => k in body).map(k => [k, body[k]]));

export function createStore(sb) {
  let chain = Promise.resolve();
  const queue = job => { const run = chain.then(job); chain = run.catch(() => {}); return run; };
  const check = ({ error }) => { if (error) throw error; };

  /** Load events with their rows. Pass { id }, { shareToken } or { userId } (events that user is a member of). */
  const load = async ({ id, shareToken, userId } = {}) => {
    let eq = sb.from('mehfil_events').select('*').order('created_at', { ascending: false });
    if (id) eq = eq.eq('id', id); if (shareToken) eq = eq.eq('share_token', shareToken);
    let roles = new Map();
    if (userId) {
      const mine = await sb.from('mehfil_event_members').select('event_id, role').eq('user_id', userId); check(mine);
      if (!mine.data.length) return [];
      roles = new Map(mine.data.map(m => [m.event_id, m.role])); eq = eq.in('id', [...roles.keys()]);
    }
    const events = await eq; check(events);
    if (!events.data.length) return [];
    const ids = events.data.map(row => row.id);
    const filtered = !!(id || shareToken || userId);
    const lists = await Promise.all(KINDS.map(k => { const q = sb.from(COLLECTIONS[k].table).select('*').order('seq', { ascending: true }); return filtered ? q.in('event_id', ids) : q; }));
    lists.forEach(check);
    const byId = new Map(events.data.map(row => [row.id, { ...fromRow(EVENT_FIELDS, row, { shareToken: row.share_token, createdAt: row.created_at }), ...Object.fromEntries(KINDS.map(k => [k, []])) }]));
    KINDS.forEach((kind, i) => {
      for (const row of lists[i].data) byId.get(row.event_id)?.[kind].push(fromRow(COLLECTIONS[kind].fields, row));
    });
    for (const event of byId.values()) { event.budget = Number(event.budget) || 0; event.settings ||= {}; if (userId) event.myRole = roles.get(event.id); }
    return [...byId.values()];
  };

  const eventRow = event => ({ id: event.id, share_token: event.shareToken, created_at: event.createdAt || new Date().toISOString(), ...toRow(EVENT_FIELDS, event) });
  const itemRow = (kind, event, item) => { if (kind === 'guests' && !item.inviteCode) item.inviteCode = newCode(); return { id: item.id, event_id: event.id, ...toRow(COLLECTIONS[kind].fields, item) }; };

  return {
    load,
    /** Team: who can sign in and work on an event. */
    roleOf: async (eventId, userId) => { const r = await sb.from('mehfil_event_members').select('role').eq('event_id', eventId).eq('user_id', userId).maybeSingle(); check(r); return r.data?.role || null; },
    members: async eventId => { const r = await sb.from('mehfil_event_members').select('user_id, email, name, role, created_at').eq('event_id', eventId).order('created_at'); check(r); return r.data.map(m => ({ userId: m.user_id, email: m.email, name: m.name, role: m.role })); },
    addMember: (eventId, user, role = 'editor') => queue(async () => check(await sb.from('mehfil_event_members').upsert({ event_id: eventId, user_id: user.id, email: user.email, name: user.name || '', role }, { onConflict: 'event_id,user_id', ignoreDuplicates: role !== 'owner' }))),
    removeMember: (eventId, userId) => queue(async () => check(await sb.from('mehfil_event_members').delete().eq('event_id', eventId).eq('user_id', userId).neq('role', 'owner'))),
    saveEvent: event => queue(async () => check(await sb.from('mehfil_events').upsert(eventRow(event)))),
    /** Deletes every event; guests, schedule, tasks, vendors, expenses and members cascade. */
    removeAllEvents: () => queue(async () => check(await sb.from('mehfil_events').delete().neq('id', ''))),
    removeEvent: eventId => queue(async () => check(await sb.from('mehfil_events').delete().eq('id', eventId))),
    saveItem: (kind, event, item) => queue(async () => check(await sb.from(COLLECTIONS[kind].table).upsert(itemRow(kind, event, item)))),
    /** Web Push subscriptions. */
    addSubscription: (sub) => queue(async () => check(await sb.from('mehfil_push_subscriptions').upsert({ id: sub.id, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, audience: sub.audience, guest_id: sub.guestId || null, event_id: sub.eventId || null, user_id: sub.userId || null, guest_name: sub.guestName || '' }, { onConflict: 'endpoint' }))),
    removeSubscription: (endpoint) => queue(async () => check(await sb.from('mehfil_push_subscriptions').delete().eq('endpoint', endpoint))),
    dropSubscriptions: (endpoints) => queue(async () => { if (endpoints.length) check(await sb.from('mehfil_push_subscriptions').delete().in('endpoint', endpoints)); }),
    /** Guest subscriptions with the guest they belong to (for per-guest reminders). */
    guestSubsDetailed: async (eventId) => { const r = await sb.from('mehfil_push_subscriptions').select('endpoint, p256dh, auth, guest_id').eq('audience', 'guest').eq('event_id', eventId); check(r); return r.data.map(x => ({ endpoint: x.endpoint, p256dh: x.p256dh, auth: x.auth, guestId: x.guest_id })); },
    /** Activity feed. Both fail quietly, so a database without the table still works. */
    addActivity: async (eventId, text) => { try { await sb.from('mehfil_activity').insert({ event_id: eventId, text }); } catch { /* feed is optional */ } },
    listActivity: async (eventId) => { const r = await sb.from('mehfil_activity').select('id, text, created_at').eq('event_id', eventId).order('id', { ascending: false }).limit(20); return r.error ? [] : r.data.map(x => ({ id: x.id, text: x.text, createdAt: x.created_at })); },
    guestSubs: async (eventId) => { const r = await sb.from('mehfil_push_subscriptions').select('endpoint, p256dh, auth').eq('audience', 'guest').eq('event_id', eventId); check(r); return r.data; },
    teamSubs: async (eventId) => {
      const m = await sb.from('mehfil_event_members').select('user_id').eq('event_id', eventId); check(m); if (!m.data.length) return [];
      const r = await sb.from('mehfil_push_subscriptions').select('endpoint, p256dh, auth').eq('audience', 'team').in('user_id', m.data.map(x => x.user_id)); check(r); return r.data;
    },
    eventBasics: async (eventId) => { const r = await sb.from('mehfil_events').select('id, name, share_token').eq('id', eventId).maybeSingle(); check(r); return r.data ? { id: r.data.id, name: r.data.name, shareToken: r.data.share_token } : null; },
    saveMany: (kind, eventId, items) => queue(async () => { if (items.length) check(await sb.from(COLLECTIONS[kind].table).upsert(items.map(item => itemRow(kind, { id: eventId }, item)))); }),
    removeItem: (kind, itemId, eventId) => queue(async () => { let q = sb.from(COLLECTIONS[kind].table).delete().eq('id', itemId); if (eventId) q = q.eq('event_id', eventId); check(await q); }),
    /** One collection of one event (no full event load). */
    getItems: async (kind, eventId) => { const r = await sb.from(COLLECTIONS[kind].table).select('*').eq('event_id', eventId).order('seq'); check(r); return r.data.map(row => fromRow(COLLECTIONS[kind].fields, row)); },
    /** Update only the given fields of one row; returns the updated item or null. */
    patchItem: (kind, eventId, itemId, patch) => queue(async () => {
      const row = toRow(COLLECTIONS[kind].fields, patch); const table = sb.from(COLLECTIONS[kind].table);
      const r = Object.keys(row).length ? await table.update(row).eq('id', itemId).eq('event_id', eventId).select().maybeSingle() : await table.select().eq('id', itemId).eq('event_id', eventId).maybeSingle();
      check(r); return r.data ? fromRow(COLLECTIONS[kind].fields, r.data) : null;
    }),
    /** Save an event together with all its rows (used by the demo and the JSON import). */
    saveAll: event => queue(async () => {
      check(await sb.from('mehfil_events').upsert(eventRow(event)));
      for (const kind of KINDS) if (event[kind]?.length) check(await sb.from(COLLECTIONS[kind].table).upsert(event[kind].map(item => itemRow(kind, event, item))));
    }),
  };
}
