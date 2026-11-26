-- La Fontana database schema (Postgres / Supabase).
-- Run in the Supabase SQL editor, then run db/seed.sql.

create table if not exists menu_items (
  id            text primary key,              -- slug, matches assets/<id>.webp
  name          text not null,
  price_pence   integer not null check (price_pence >= 0),
  ingredients   text[] not null default '{}',
  note          text,
  allergens     text[] not null default '{}',
  available     boolean not null default true,
  sort_order    integer not null default 0,
  category      text not null default 'pizza' check (category in ('pizza','side','drink')),  -- migration 003
  archived      boolean not null default false,                                               -- migration 003
  created_at    timestamptz not null default now()
);

create table if not exists toppings (
  id            serial primary key,
  name          text not null unique,
  price_pence   integer not null default 100 check (price_pence >= 0),
  available     boolean not null default true,
  sort_order    integer not null default 0,
  archived      boolean not null default false                                                -- migration 003
);

create table if not exists orders (
  id                 uuid primary key default gen_random_uuid(),
  number             serial,                    -- internal running number (staff only)
  reference          text unique,               -- public order reference e.g. LF-K7M2-9QX4 (migration 005)
  customer_name      text not null,
  customer_phone     text not null,
  customer_email     text,
  collection_time    timestamptz,
  notes              text,
  status             text not null default 'pending_payment'
                     check (status in ('pending_payment','requested','paid','accepted','preparing','ready','collected','cancelled')),
  total_pence        integer not null check (total_pence >= 0),
  stripe_session_id  text unique,
  created_at         timestamptz not null default now()
);

create table if not exists order_items (
  id                   uuid primary key default gen_random_uuid(),
  order_id             uuid not null references orders(id) on delete cascade,
  menu_item_id         text not null references menu_items(id),
  item_name            text not null,           -- snapshot at order time
  unit_price_pence     integer not null,        -- snapshot incl. toppings
  quantity             integer not null check (quantity between 1 and 30),
  removed_ingredients  text[] not null default '{}',
  toppings             jsonb not null default '[]'
);

create table if not exists settings (
  key    text primary key,
  value  jsonb not null
);

-- Staff holds on collection slots (migration 004): reserved places and fully closed slots.
create table if not exists slot_holds (
  slot_time  timestamptz primary key,
  held       integer not null default 0 check (held >= 0),
  blocked    boolean not null default false,
  note       text,
  updated_at timestamptz not null default now()
);

-- Row level security: the public site may only read the menu.
-- Orders are written by the API using the service-role key (which bypasses RLS).
alter table menu_items  enable row level security;
alter table toppings    enable row level security;
alter table orders      enable row level security;
alter table order_items enable row level security;
alter table settings    enable row level security;
alter table slot_holds  enable row level security;

drop policy if exists "public read menu" on menu_items;
create policy "public read menu" on menu_items for select using (true);
drop policy if exists "public read toppings" on toppings;
create policy "public read toppings" on toppings for select using (true);
