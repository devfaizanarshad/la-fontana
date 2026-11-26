-- Run once in the Supabase SQL editor (after migration-004). Safe to run twice.
-- Public order reference shown to customers (screen + emails), e.g. LF-K7M2-9QX4: random, not in sequence,
-- so customers cannot tell how many orders the restaurant has. orders.number stays as the internal running number.

alter table orders add column if not exists reference text;

-- Give existing (test) orders a reference too.
update orders
   set reference = 'LF-' || upper(substr(md5(id::text), 1, 4)) || '-' || upper(substr(md5(id::text), 5, 4))
 where reference is null;

create unique index if not exists orders_reference_key on orders (reference);
