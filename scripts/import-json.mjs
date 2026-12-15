// One-off: copy events from the old data/mehfil.json into Supabase tables.
// Usage: npm run import:json   (after running supabase/schema.sql and filling .env)
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { createStore } from '../lib/store.mjs';
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false }, realtime: { transport: ws } });
const store = createStore(sb);
const { events = [] } = JSON.parse(await readFile(new URL('../data/mehfil.json', import.meta.url), 'utf8'));
if (!events.length) { console.log('No events to import.'); process.exit(0); }
for (const event of events) await store.saveAll(event);
console.log(`Imported ${events.length} event(s). Create your owner login on the setup screen.`);
