-- Run once in the Supabase SQL editor (Dashboard → SQL Editor → New query).

-- All of Mehfil's tables start with mehfil_, so it can share a Supabase project with other apps.
-- This script never renames or drops another table.

-- Upgrading an install that still uses the old, unprefixed names? Run migrate-prefix.sql first.
do $$
begin
  if to_regclass('public.mehfil_events') is null and exists (
       select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'share_token') then
    raise exception 'Run supabase/migrate-prefix.sql first, then this file.';
  end if;
end $$;

create table if not exists public.mehfil_events (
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

create table if not exists public.mehfil_guests (
  id                text primary key,
  event_id          text not null references public.mehfil_events(id) on delete cascade,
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
alter table public.mehfil_guests add column if not exists fn_rsvp jsonb not null default '{}'::jsonb;
alter table public.mehfil_guests add column if not exists table_name text not null default '';

create table if not exists public.mehfil_schedule_items (
  id          text primary key,
  event_id    text not null references public.mehfil_events(id) on delete cascade,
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
alter table public.mehfil_schedule_items add column if not exists map_url text not null default '';
alter table public.mehfil_schedule_items add column if not exists audience text not null default 'all';
alter table public.mehfil_schedule_items add column if not exists guest_ids jsonb not null default '[]'::jsonb;

create table if not exists public.mehfil_updates (
  id         text primary key,
  event_id   text not null references public.mehfil_events(id) on delete cascade,
  seq        bigint generated always as identity,
  title      text not null default 'Untitled',
  message    text not null default '',
  image_url  text not null default '',
  created_at timestamptz not null default now()
);
alter table public.mehfil_updates add column if not exists image_url text not null default '';  -- photo on a live update

-- Photos shared by guests on the guest page.
create table if not exists public.mehfil_memories (
  id         text primary key,
  event_id   text not null references public.mehfil_events(id) on delete cascade,
  seq        bigint generated always as identity,
  name       text not null default '',
  caption    text not null default '',
  image_url  text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists mehfil_memories_event_seq_idx on public.mehfil_memories(event_id, seq);
alter table public.mehfil_memories enable row level security;

-- Blessings / wishes left by guests on the guest page.
create table if not exists public.mehfil_wishes (
  id         text primary key,
  event_id   text not null references public.mehfil_events(id) on delete cascade,
  seq        bigint generated always as identity,
  name       text not null default '',
  message    text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.mehfil_tasks (
  id       text primary key,
  event_id text not null references public.mehfil_events(id) on delete cascade,
  seq      bigint generated always as identity,
  title    text not null default 'Untitled',
  category text not null default '',
  owner    text not null default '',
  due_date text not null default '',
  priority text not null default 'Normal',
  status   text not null default 'To do',
  note     text not null default ''
);

create table if not exists public.mehfil_vendors (
  id       text primary key,
  event_id text not null references public.mehfil_events(id) on delete cascade,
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

create table if not exists public.mehfil_expenses (
  id        text primary key,
  event_id  text not null references public.mehfil_events(id) on delete cascade,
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
create table if not exists public.mehfil_event_members (
  event_id   text not null references public.mehfil_events(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  email      text not null default '',
  name       text not null default '',
  role       text not null default 'editor',
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index if not exists mehfil_event_members_user_idx on public.mehfil_event_members(user_id);

-- Existing events (created before teams existed) belong to the workspace owner.
insert into public.mehfil_event_members (event_id, user_id, email, name, role)
select e.id, u.id, coalesce(u.email, ''), coalesce(u.raw_user_meta_data->>'name', ''), 'owner'
from public.mehfil_events e cross join auth.users u
where u.raw_app_meta_data->>'role' = 'owner'
on conflict do nothing;

-- Indexes. Every query filters by event_id and orders by seq, so a composite (event_id, seq) index serves both
-- in one lookup. (share_token and event_members' primary key are already indexed by their constraints.)
-- Web Push: browsers/phones that opted in to notifications.
--   audience 'guest' = a guest of event_id (gets live updates); 'team' = a signed-in team member (gets RSVP alerts).
create table if not exists public.mehfil_push_subscriptions (
  id         text primary key,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  audience   text not null default 'guest',
  event_id   text references public.mehfil_events(id) on delete cascade,
  user_id    uuid references auth.users(id) on delete cascade,
  guest_name text not null default '',
  created_at timestamptz not null default now()
);
-- A table with this name may already exist with other columns; bring it up to date.
alter table public.mehfil_push_subscriptions add column if not exists endpoint   text;
alter table public.mehfil_push_subscriptions add column if not exists p256dh     text;
alter table public.mehfil_push_subscriptions add column if not exists auth       text;
alter table public.mehfil_push_subscriptions add column if not exists audience   text not null default 'guest';
alter table public.mehfil_push_subscriptions add column if not exists event_id   text references public.mehfil_events(id) on delete cascade;
alter table public.mehfil_push_subscriptions add column if not exists user_id    uuid references auth.users(id) on delete cascade;
alter table public.mehfil_push_subscriptions add column if not exists guest_name text not null default '';
alter table public.mehfil_push_subscriptions add column if not exists created_at timestamptz not null default now();
-- Old rows without a usable endpoint are unusable; clear them, then enforce uniqueness (upsert relies on it).
delete from public.mehfil_push_subscriptions where endpoint is null or p256dh is null or auth is null;
create unique index if not exists mehfil_push_subscriptions_endpoint_key on public.mehfil_push_subscriptions(endpoint);

create index if not exists mehfil_push_subscriptions_event_idx on public.mehfil_push_subscriptions(event_id) where audience = 'guest';
create index if not exists mehfil_push_subscriptions_user_idx  on public.mehfil_push_subscriptions(user_id) where audience = 'team';

-- Personal invitation links, QR check-in and pickups.
alter table public.mehfil_guests add column if not exists invite_code text;
alter table public.mehfil_guests add column if not exists pickup jsonb;
update public.mehfil_guests set invite_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 16) where invite_code is null;
create unique index if not exists mehfil_guests_invite_code_key on public.mehfil_guests(invite_code) where invite_code is not null;
alter table public.mehfil_push_subscriptions add column if not exists guest_id text;

-- Rate limiting for public actions (shared by every server instance).
create table if not exists public.mehfil_rate_limits (
  key      text primary key,
  hits     int not null default 0,
  reset_at timestamptz not null
);
alter table public.mehfil_rate_limits enable row level security;

-- Activity feed: what guests did, newest first, for the hosts.
create table if not exists public.mehfil_activity (
  id         bigint generated always as identity primary key,
  event_id   text not null references public.mehfil_events(id) on delete cascade,
  text       text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists mehfil_activity_event_idx on public.mehfil_activity(event_id, id desc);
alter table public.mehfil_activity enable row level security;

create index if not exists mehfil_guests_event_seq_idx         on public.mehfil_guests(event_id, seq);
create index if not exists mehfil_schedule_items_event_seq_idx on public.mehfil_schedule_items(event_id, seq);
create index if not exists mehfil_updates_event_seq_idx        on public.mehfil_updates(event_id, seq);
create index if not exists mehfil_wishes_event_seq_idx         on public.mehfil_wishes(event_id, seq);
create index if not exists mehfil_tasks_event_seq_idx          on public.mehfil_tasks(event_id, seq);
create index if not exists mehfil_vendors_event_seq_idx        on public.mehfil_vendors(event_id, seq);
create index if not exists mehfil_expenses_event_seq_idx       on public.mehfil_expenses(event_id, seq);
create index if not exists mehfil_guests_event_status_idx      on public.mehfil_guests(event_id, status);  -- RSVP counts
create index if not exists mehfil_events_created_idx           on public.mehfil_events(created_at desc);   -- newest-first lists
create index if not exists mehfil_events_demo_idx              on public.mehfil_events(demo) where demo;
create index if not exists mehfil_event_members_event_idx      on public.mehfil_event_members(event_id);   -- team list

-- Only the Node server (service-role key) touches these tables.
-- RLS on with no policies = the public anon key cannot read or write anything.
alter table public.mehfil_events         enable row level security;
alter table public.mehfil_guests         enable row level security;
alter table public.mehfil_schedule_items enable row level security;
alter table public.mehfil_updates        enable row level security;
alter table public.mehfil_tasks          enable row level security;
alter table public.mehfil_vendors        enable row level security;
alter table public.mehfil_expenses       enable row level security;
alter table public.mehfil_wishes         enable row level security;
alter table public.mehfil_push_subscriptions enable row level security;
alter table public.mehfil_event_members  enable row level security;
