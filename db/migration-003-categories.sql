-- Run once in the Supabase SQL editor (after migration-002).
-- Menu categories (pizza / side / drink) and soft-delete so removed items keep their order history.

alter table menu_items add column if not exists category text not null default 'pizza';
alter table menu_items drop constraint if exists menu_items_category_check;
alter table menu_items add constraint menu_items_category_check check (category in ('pizza','side','drink'));
alter table menu_items add column if not exists archived boolean not null default false;

alter table toppings add column if not exists archived boolean not null default false;
