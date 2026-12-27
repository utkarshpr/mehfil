// Pure rules shared by the API (kept separate so they can be unit-tested without a database).

/** Is this guest invited to this function? */
export const isInvited = (fn, guest) => (fn.audience || 'all') !== 'selected' || (fn.guestIds || []).includes(guest.id);

/**
 * Apply a guest's per-function answers ({ [functionId]: 'Attending' | 'Declined' }).
 * Only functions the guest is invited to are accepted. Updates the overall RSVP status to match:
 * attending any function -> Confirmed; declining everything they answered for -> Declined.
 * Returns the number of answers recorded.
 */
export function applyFnRsvp(event, guest, responses) {
  if (!responses || typeof responses !== 'object') return 0;
  const invited = new Map(event.schedule.filter(fn => isInvited(fn, guest)).map(fn => [fn.id, fn]));
  const next = { ...(guest.fnRsvp || {}) }; let count = 0;
  for (const [fnId, answer] of Object.entries(responses)) {
    if (!invited.has(fnId) || !['Attending', 'Declined'].includes(answer)) continue;
    next[fnId] = answer; count++;
  }
  if (!count) return 0;
  guest.fnRsvp = next;
  const answers = [...invited.keys()].map(id => next[id]).filter(Boolean);
  guest.status = answers.includes('Attending') ? 'Confirmed' : 'Declined';
  guest.updatedAt = new Date().toISOString();
  return count;
}

const TEMPLATE = [
  ['Set total budget and expected guest count', 'Planning', 300, 'High'],
  ['Shortlist and book the venue', 'Venue', 290, 'High'],
  ['Fix the wedding date with the pandit / officiant', 'Ceremony', 280, 'High'],
  ['Book photographer and videographer', 'Photography', 260, 'High'],
  ['Book caterer and finalise the menu tasting', 'Catering', 240, 'High'],
  ['Draft the first guest list', 'Guests', 230, 'Normal'],
  ['Book decorator and florist', 'Decor', 210, 'Normal'],
  ['Choose wedding outfits and jewellery', 'Attire', 200, 'Normal'],
  ['Book makeup artist and mehendi artist', 'Beauty', 180, 'Normal'],
  ['Book music, DJ or band for sangeet', 'Entertainment', 170, 'Normal'],
  ['Design and approve invitations', 'Invitations', 120, 'Normal'],
  ['Book guest accommodation and transport', 'Travel', 110, 'High'],
  ['Send out invitations', 'Invitations', 90, 'High'],
  ['Plan haldi, mehendi and sangeet details', 'Functions', 75, 'Normal'],
  ['Arrange return gifts and welcome hampers', 'Gifts', 60, 'Low'],
  ['Collect RSVPs and chase pending replies', 'Guests', 45, 'High'],
  ['Confirm final menu and headcount with caterer', 'Catering', 30, 'High'],
  ['Prepare seating plan', 'Guests', 21, 'Normal'],
  ['Final outfit fittings', 'Attire', 21, 'Normal'],
  ['Confirm all vendors, timings and payments', 'Planning', 14, 'High'],
  ['Pack for the wedding and function essentials', 'Planning', 7, 'Normal'],
  ['Brief family helpers with roles for each function', 'Planning', 5, 'Normal'],
  ['Settle final vendor balances and tips', 'Budget', 2, 'High'],
  ['Relax — and enjoy the celebration', 'Self-care', 1, 'Low'],
];
const shiftDate = (isoDate, days) => {
  const d = new Date(`${isoDate}T12:00:00Z`); if (Number.isNaN(d.valueOf())) return '';
  d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10);
};
/** Task objects (without ids) for a wedding checklist, due dates counted back from the event date. */
export const weddingChecklist = (eventDate) => TEMPLATE.map(([title, category, daysBefore, priority]) => ({ title, category, owner: '', dueDate: eventDate ? shiftDate(eventDate, daysBefore) : '', priority, status: 'To do', note: '' }));

/** Clean a guest's public message (blessing). Returns null if unusable. */
export function cleanWish(body) {
  const name = String(body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const message = String(body?.message || '').replace(/[ \t]+/g, ' ').trim().slice(0, 400);
  return name && message ? { name, message } : null;
}

// ---- personal invite links, pickups, QR check-in, reminders ----

/** Whitelist and trim a pickup assignment. Returns null to clear it. */
export function cleanPickup(value) {
  if (!value || typeof value !== 'object') return null;
  const field = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const pickup = { driver: field(value.driver, 80), phone: field(value.phone, 30), vehicle: field(value.vehicle, 80), time: field(value.time, 40), place: field(value.place, 160), note: field(value.note, 240) };
  return Object.values(pickup).some(Boolean) ? pickup : null;
}

const QR_PREFIX = 'MEHFIL:';
/** What goes inside a guest's QR code. */
export const qrPayload = (code) => `${QR_PREFIX}${code}`;
/** The invite code inside a scanned QR (or a typed code); null if it isn't ours. */
export const parseQr = (text) => {
  const raw = String(text || '').trim(); const code = raw.startsWith(QR_PREFIX) ? raw.slice(QR_PREFIX.length) : raw;
  return /^[A-Za-z0-9_-]{8,40}$/.test(code) ? code : null;
};

/** The guest whose personal code matches, or undefined. */
export const guestByCode = (event, code) => {
  const value = String(code || ''); return value.length >= 8 ? event.guests.find((g) => g.inviteCode === value) : undefined;
};

/**
 * Plan a reminder to everyone with a pending RSVP.
 * subs: [{ endpoint, p256dh, auth, guestId }]. Returns { targets: [{ guest, subs }], without: [guest] } —
 * `without` have no notification subscription, so the host can reach them on WhatsApp instead.
 */
export function planReminders(guests, subs) {
  const byGuest = new Map(); for (const s of subs) { if (!s.guestId) continue; if (!byGuest.has(s.guestId)) byGuest.set(s.guestId, []); byGuest.get(s.guestId).push(s); }
  const targets = []; const without = [];
  for (const guest of guests.filter((g) => g.status === 'Pending')) { const list = byGuest.get(guest.id); if (list?.length) targets.push({ guest, subs: list }); else without.push(guest); }
  return { targets, without };
}

// ---- host and guest summaries ----

/** Things the host should act on, most urgent first. `today` is yyyy-mm-dd. */
export function needsAttention(event, today) {
  const items = []; const add = (section, count, one, many) => { if (count) items.push({ section, count, label: count === 1 ? one : many }); };
  add('Tasks', (event.tasks || []).filter((t) => t.status !== 'Done' && t.dueDate && t.dueDate < today).length, 'task is overdue', 'tasks are overdue');
  add('Vendors & budget', (event.expenses || []).filter((x) => x.status !== 'Paid' && x.dueDate && x.dueDate <= today).length, 'payment is due', 'payments are due');
  add('Guest list', (event.guests || []).filter((g) => g.status === 'Pending').length, 'guest hasn’t replied', 'guests haven’t replied');
  add('Travel plans', (event.guests || []).filter((g) => g.travel?.arrivalDate && g.travel.arrivalDate >= today && !g.pickup).length, 'arrival has no pickup', 'arrivals have no pickup');
  return items;
}

/** A Date for yyyy-mm-dd plus "10:30 AM" / "18:00" (9:00 if the time is free text). */
export function startOf(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return null;
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(String(time || '').trim()); let hours = 9; let minutes = 0;
  if (m) { hours = Number(m[1]); minutes = Number(m[2] || 0); const half = m[3]?.toUpperCase(); if (half === 'PM' && hours < 12) hours += 12; if (half === 'AM' && hours === 12) hours = 0; }
  const value = new Date(`${date}T00:00:00`); value.setHours(hours, minutes, 0, 0); return Number.isNaN(value.valueOf()) ? null : value;
}

/** The function happening now (started under 2 hours ago) or coming next. */
export function nextFunction(schedule, now = new Date()) {
  return (schedule || []).map((fn) => ({ fn, at: startOf(fn.date, fn.time) })).filter((x) => x.at && x.at.getTime() + 2 * 3600000 > now.getTime()).sort((a, b) => a.at - b.at)[0] || null;
}
