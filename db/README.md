# Database (Supabase / Postgres)

Every change to the database is recorded here as SQL so the same steps can be run on production.

## Setting up a NEW database (e.g. production)

Run these in the Supabase **SQL Editor**, in this order:

| # | File | What it does |
|---|------|--------------|
| 1 | `schema.sql` | Creates all tables in their **current** form, plus row-level security |
| 2 | `seed.sql` | Loads the 15 menu items and 12 toppings |
| 3 | `migration-002-slot-requests.sql` | Safe to run: adds the `slot_capacity` setting (the `requested` status is already in `schema.sql`) |

`schema.sql` already includes everything from migrations 003, 004 and 005, so a fresh database does **not** need them.
All files are idempotent (safe to run twice).

## Updating an EXISTING database

Run only the migrations it hasn't had yet, in numeric order:

| File | Added | Run on dev? |
|------|-------|-------------|
| `migration-002-slot-requests.sql` | `requested` order status, `slot_capacity` setting, index on collection time | yes |
| `migration-003-categories.sql` | `menu_items.category` (pizza/side/drink), `menu_items.archived`, `toppings.archived` | **run it** |
| `migration-005-order-reference.sql` | `orders.reference`: random public order code like LF-K7M2-9QX4 (replaces the visible running number) | **run it** |
| `migration-004-slot-holds.sql` | `slot_holds` table: staff can reserve places in a slot or close it (admin Settings calendar) | **run it** |

If you are unsure what a database has, running every migration again is harmless.

## Settings rows (table `settings`)

Created on first use by the staff screen, no SQL needed:
`slot_capacity` (orders per 15-minute slot, default 3) and `ordering_paused` (true/false).

## Rules for future changes

1. Never change the database by clicking in the dashboard only. Write the SQL as `migration-00N-name.sql` here first.
2. Make it idempotent (`if not exists`, `drop constraint if exists`, `on conflict do nothing`).
3. Update `schema.sql` to the new final shape and note the migration number in a comment.
4. Add a row to the table above.
