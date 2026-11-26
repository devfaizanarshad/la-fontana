-- Run once in the Supabase SQL editor (after migration-003). Safe to run twice.
-- Lets staff hold back places in a collection slot (e.g. phone orders) or close a slot completely.
--   held    = places reserved by staff (they count towards slot_capacity, so fewer are left online)
--   blocked = whole slot closed: customers cannot book it or even send a request

create table if not exists slot_holds (
  slot_time  timestamptz primary key,          -- the exact slot start, same value as orders.collection_time
  held       integer not null default 0 check (held >= 0),
  blocked    boolean not null default false,
  note       text,
  updated_at timestamptz not null default now()
);

alter table slot_holds enable row level security;   -- no public policy: only the API (secret key) reads/writes
