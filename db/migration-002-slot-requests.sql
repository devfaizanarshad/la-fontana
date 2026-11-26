-- Run once in the Supabase SQL editor (after schema.sql).
-- Adds the 'requested' status: a customer asked for a slot that was already full and the owner must approve it.
alter table orders drop constraint if exists orders_status_check;
alter table orders add constraint orders_status_check
  check (status in ('pending_payment','requested','paid','accepted','preparing','ready','collected','cancelled'));

-- Max orders per 15-minute collection slot (the kitchen's capacity). Change the number any time.
insert into settings (key, value) values ('slot_capacity', '3'::jsonb)
on conflict (key) do nothing;

create index if not exists orders_collection_time_idx on orders (collection_time);
