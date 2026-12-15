-- Run once in the Supabase SQL editor (Dashboard → SQL Editor → New query).

-- Safety step: if tables with these names already exist from an earlier attempt (different columns),
-- `create table if not exists` would silently skip them and later steps fail (e.g. "column event_id does not exist").
-- Rename any such leftovers to *_old_<timestamp> (nothing is deleted) so the tables below are created fresh.
do $$
declare t text; suffix text := to_char(now(), 'YYYYMMDDHH24MISS');
begin
  -- earlier single-table version: events(id, share_token, data jsonb)
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'data')
     or (exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'events')
         and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'share_token')) then
    -- child tables reference events, so move any leftovers out of the way first
    foreach t in array array['guests','schedule_items','updates','tasks','vendors','expenses'] loop
      if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = t) then
        execute format('alter table public.%I rename to %I', t, t || '_old_' || suffix);
      end if;
    end loop;
    execute format('alter table public.events rename to %I', 'events_old_' || suffix);
  end if;
  foreach t in array array['guests','schedule_items','updates','tasks','vendors','expenses'] loop
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = t)
       and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'event_id') then
      execute format('alter table public.%I rename to %I', t, t || '_old_' || suffix);
    end if;
  end loop;
end $$;

create table if not exists public.events (
  id            text primary key,
  share_token   text not null unique,
  name          text not null,
  type          text not null default 'Wedding',
  date          text not null default '',
  location      text not null default '',
  host_names    text not null default '',
  welcome       text not null default '',
  cover         text not null default '',
  accent        text not null default '#31584a',
  dress_code    text not null default '',
  contact_name  text not null default '',
  contact_phone text not null default '',
  map_url       text not null default '',
  budget        numeric not null default 0,
  settings      jsonb not null default '{}'::jsonb,
  demo          boolean not null default false,
  created_at    timestamptz not null default now()
);

create table if not exists public.guests (
  id                text primary key,
  event_id          text not null references public.events(id) on delete cascade,
  seq               bigint generated always as identity,
  name              text not null,
  group_name        text not null default '',
  contact           text not null default '',
  status            text not null default 'Pending',   -- Pending | Confirmed | Declined
  plus_ones         int  not null default 0,
  dietary           text not null default '',
  note              text not null default '',
  checked_in        boolean not null default false,
  rsvp_note         text not null default '',
  rsvp_updated_at   timestamptz,
  travel            jsonb,                              -- arrival/return details
  travel_updated_at timestamptz,
  fn_rsvp           jsonb not null default '{}'::jsonb,  -- per-function answers: { functionId: Attending | Declined }
  table_name        text not null default ''             -- seating, e.g. "Table 4"
);
alter table public.guests add column if not exists fn_rsvp jsonb not null default '{}'::jsonb;
alter table public.guests add column if not exists table_name text not null default '';

create table if not exists public.schedule_items (
  id          text primary key,
  event_id    text not null references public.events(id) on delete cascade,
  seq         bigint generated always as identity,
  date        text not null default '',
  time        text not null default '',
  title       text not null default 'Untitled',
  venue       text not null default '',
  dress_code  text not null default '',
  description text not null default '',
  map_url     text not null default '',
  audience    text not null default 'all',      -- all | selected (who is invited to this function)
  guest_ids   jsonb not null default '[]'::jsonb  -- invited guest ids when audience = selected
);
alter table public.schedule_items add column if not exists map_url text not null default '';
alter table public.schedule_items add column if not exists audience text not null default 'all';
alter table public.schedule_items add column if not exists guest_ids jsonb not null default '[]'::jsonb;

create table if not exists public.updates (
  id         text primary key,
  event_id   text not null references public.events(id) on delete cascade,
  seq        bigint generated always as identity,
  title      text not null default 'Untitled',
  message    text not null default '',
  image_url  text not null default '',
  created_at timestamptz not null default now()
);
alter table public.updates add column if not exists image_url text not null default '';  -- photo on a live update

-- Photos shared by guests on the guest page.
create table if not exists public.memories (
  id         text primary key,
  event_id   text not null references public.events(id) on delete cascade,
  seq        bigint generated always as identity,
  name       text not null default '',
  caption    text not null default '',
  image_url  text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists memories_event_seq_idx on public.memories(event_id, seq);
alter table public.memories enable row level security;

-- Blessings / wishes left by guests on the guest page.
create table if not exists public.wishes (
  id         text primary key,
  event_id   text not null references public.events(id) on delete cascade,
  seq        bigint generated always as identity,
  name       text not null default '',
  message    text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id       text primary key,
  event_id text not null references public.events(id) on delete cascade,
  seq      bigint generated always as identity,
  title    text not null default 'Untitled',
  category text not null default '',
  owner    text not null default '',
  due_date text not null default '',
  priority text not null default 'Normal',
  status   text not null default 'To do',
  note     text not null default ''
);

create table if not exists public.vendors (
  id       text primary key,
  event_id text not null references public.events(id) on delete cascade,
  seq      bigint generated always as identity,
  name     text not null default '',
  title    text not null default 'Untitled',
  category text not null default '',
  contact  text not null default '',
  status   text not null default '',
  quoted   numeric not null default 0,
  paid     numeric not null default 0,
  note     text not null default ''
);

create table if not exists public.expenses (
  id        text primary key,
  event_id  text not null references public.events(id) on delete cascade,
  seq       bigint generated always as identity,
  title     text not null default 'Untitled',
  category  text not null default '',
  amount    numeric not null default 0,
  status    text not null default 'Due',
  due_date  text not null default '',
  vendor_id text not null default '',
  note      text not null default ''
);

-- Team: people who can sign in and work on an event. role: owner (creator) | editor (invited).
create table if not exists public.event_members (
  event_id   text not null references public.events(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  email      text not null default '',
  name       text not null default '',
  role       text not null default 'editor',
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index if not exists event_members_user_idx on public.event_members(user_id);

-- Existing events (created before teams existed) belong to the workspace owner.
insert into public.event_members (event_id, user_id, email, name, role)
select e.id, u.id, coalesce(u.email, ''), coalesce(u.raw_user_meta_data->>'name', ''), 'owner'
from public.events e cross join auth.users u
where u.raw_app_meta_data->>'role' = 'owner'
on conflict do nothing;

-- Indexes. Every query filters by event_id and orders by seq, so a composite (event_id, seq) index serves both
-- in one lookup. (share_token and event_members' primary key are already indexed by their constraints.)
drop index if exists public.guests_event_idx;
drop index if exists public.schedule_items_event_idx;
drop index if exists public.updates_event_idx;
drop index if exists public.tasks_event_idx;
drop index if exists public.vendors_event_idx;
drop index if exists public.expenses_event_idx;
-- Web Push: browsers/phones that opted in to notifications.
--   audience 'guest' = a guest of event_id (gets live updates); 'team' = a signed-in team member (gets RSVP alerts).
-- An older push_subscriptions table with a different shape is set aside (renamed), not deleted.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'push_subscriptions')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'push_subscriptions' and column_name = 'audience') then
    execute 'alter table public.push_subscriptions rename to push_subscriptions_old_' || to_char(now(), 'YYYYMMDDHH24MISS');
  end if;
end $$;

create table if not exists public.push_subscriptions (
  id         text primary key,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  audience   text not null default 'guest',
  event_id   text references public.events(id) on delete cascade,
  user_id    uuid references auth.users(id) on delete cascade,
  guest_name text not null default '',
  created_at timestamptz not null default now()
);
-- A table with this name may already exist with other columns; bring it up to date.
alter table public.push_subscriptions add column if not exists endpoint   text;
alter table public.push_subscriptions add column if not exists p256dh     text;
alter table public.push_subscriptions add column if not exists auth       text;
alter table public.push_subscriptions add column if not exists audience   text not null default 'guest';
alter table public.push_subscriptions add column if not exists event_id   text references public.events(id) on delete cascade;
alter table public.push_subscriptions add column if not exists user_id    uuid references auth.users(id) on delete cascade;
alter table public.push_subscriptions add column if not exists guest_name text not null default '';
alter table public.push_subscriptions add column if not exists created_at timestamptz not null default now();
-- Old rows without a usable endpoint are unusable; clear them, then enforce uniqueness (upsert relies on it).
delete from public.push_subscriptions where endpoint is null or p256dh is null or auth is null;
create unique index if not exists push_subscriptions_endpoint_key on public.push_subscriptions(endpoint);

create index if not exists push_subscriptions_event_idx on public.push_subscriptions(event_id) where audience = 'guest';
create index if not exists push_subscriptions_user_idx  on public.push_subscriptions(user_id) where audience = 'team';

-- Personal invitation links, QR check-in and pickups.
alter table public.guests add column if not exists invite_code text;
alter table public.guests add column if not exists pickup jsonb;
update public.guests set invite_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 16) where invite_code is null;
create unique index if not exists guests_invite_code_key on public.guests(invite_code) where invite_code is not null;
alter table public.push_subscriptions add column if not exists guest_id text;

-- Rate limiting for public actions (shared by every server instance).
create table if not exists public.rate_limits (
  key      text primary key,
  hits     int not null default 0,
  reset_at timestamptz not null
);
alter table public.rate_limits enable row level security;

create index if not exists guests_event_seq_idx         on public.guests(event_id, seq);
create index if not exists schedule_items_event_seq_idx on public.schedule_items(event_id, seq);
create index if not exists updates_event_seq_idx        on public.updates(event_id, seq);
create index if not exists wishes_event_seq_idx         on public.wishes(event_id, seq);
create index if not exists tasks_event_seq_idx          on public.tasks(event_id, seq);
create index if not exists vendors_event_seq_idx        on public.vendors(event_id, seq);
create index if not exists expenses_event_seq_idx       on public.expenses(event_id, seq);
create index if not exists guests_event_status_idx      on public.guests(event_id, status);  -- RSVP counts
create index if not exists events_created_idx           on public.events(created_at desc);   -- newest-first lists
create index if not exists events_demo_idx              on public.events(demo) where demo;
create index if not exists event_members_event_idx      on public.event_members(event_id);   -- team list

-- Only the Node server (service-role key) touches these tables.
-- RLS on with no policies = the public anon key cannot read or write anything.
alter table public.events         enable row level security;
alter table public.guests         enable row level security;
alter table public.schedule_items enable row level security;
alter table public.updates        enable row level security;
alter table public.tasks          enable row level security;
alter table public.vendors        enable row level security;
alter table public.expenses       enable row level security;
alter table public.wishes         enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.event_members  enable row level security;
