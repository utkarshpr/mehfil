// Rate limiting for public actions. Two layers:
//  1. in-memory per server instance (instant, protects against bursts)
//  2. optional durable counter in Supabase (`rate_limits`), shared by every serverless instance.
// If the durable table is missing or the database errors, it fails open so real guests are never locked out by our own bug.
import { createHash } from 'node:crypto';

const memory = new Map();
const sweep = (now) => { if (memory.size > 5000) for (const [key, v] of memory) if (v.reset <= now) memory.delete(key); };

/** Count one hit. Returns { ok, retryAfter } (retryAfter in seconds). */
export function memoryHit(key, limit, windowMs, now = Date.now()) {
  sweep(now); const entry = memory.get(key);
  if (!entry || entry.reset <= now) { memory.set(key, { count: 1, reset: now + windowMs }); return { ok: true, retryAfter: 0 }; }
  if (entry.count >= limit) return { ok: false, retryAfter: Math.max(1, Math.ceil((entry.reset - now) / 1000)) };
  entry.count += 1; return { ok: true, retryAfter: 0 };
}
export const resetMemory = () => memory.clear();

export async function durableHit(sb, key, limit, windowMs, now = Date.now()) {
  try {
    const found = await sb.from('mehfil_rate_limits').select('hits, reset_at').eq('key', key).maybeSingle();
    if (found.error) return { ok: true, retryAfter: 0 };
    const row = found.data; const expired = !row || new Date(row.reset_at).getTime() <= now;
    if (!expired && row.hits >= limit) return { ok: false, retryAfter: Math.max(1, Math.ceil((new Date(row.reset_at).getTime() - now) / 1000)) };
    const next = expired ? { key, hits: 1, reset_at: new Date(now + windowMs).toISOString() } : { key, hits: row.hits + 1, reset_at: row.reset_at };
    await sb.from('mehfil_rate_limits').upsert(next);
    if (Math.random() < 0.02) await sb.from('mehfil_rate_limits').delete().lt('reset_at', new Date(now - 86400000).toISOString());
    return { ok: true, retryAfter: 0 };
  } catch { return { ok: true, retryAfter: 0 }; }
}

/** One stable, non-reversible id for the caller (the raw address is never stored). */
export const clientId = (req) => {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return createHash('sha256').update(forwarded || req.socket?.remoteAddress || 'unknown').digest('hex').slice(0, 16);
};

export const waitText = (seconds) => { if (seconds >= 3600) { const h = Math.ceil(seconds / 3600); return `${h} hour${h > 1 ? 's' : ''}`; } return seconds >= 60 ? `${Math.ceil(seconds / 60)} minutes` : 'a moment'; };
