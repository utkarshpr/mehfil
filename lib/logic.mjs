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
