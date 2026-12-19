-- Jimgem V1 schema. Google Sheets stays read-only (see CLAUDE.md) — this
-- Postgres DB holds everything the Sheet can't: dashboard-created orders/
-- expenses, owner-editable value lists, and staff logins.

CREATE TABLE IF NOT EXISTS staff (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  -- What this login may see. 'admin' is the whole dashboard, 'staff' is
  -- the order list, an order's details and the to-do list, with no money
  -- anywhere. Unstated means the least privileged of the two -- a
  -- permission that defaults open is one forgotten INSERT away from
  -- handing out the accounts. See scripts/migrate-030-staff-roles.sql,
  -- which back-fills the two existing rows as admins and then sets this
  -- same default.
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
  -- Copied into the login cookie at sign-in. Changing the role or the
  -- password adds one, which ends every session issued before it -- see
  -- scripts/migrate-033-session-version.sql.
  session_version INTEGER NOT NULL DEFAULT 0,
  -- An optional second way to sign in: a login matches on username OR
  -- email, so the address a person already knows gets them in. See
  -- migration 036 and src/lib/auth.ts. Set from Settings, never seeded.
  email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One address per account, case-insensitive and partial so the many rows
-- with no email yet do not all collide on NULL.
CREATE UNIQUE INDEX IF NOT EXISTS staff_email_lower_idx
  ON staff (lower(email))
  WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS flavors (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  color_glow TEXT NOT NULL,
  color_base TEXT NOT NULL,
  color_shadow TEXT NOT NULL,
  is_alcoholic BOOLEAN NOT NULL DEFAULT true,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS package_types (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  units_per_package INTEGER NOT NULL,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The kind of event an order is for. Was free text typed straight into
-- the Sheet's "סוג לקוח" column, which is why orders.customer_type is
-- still text: this table gives the owner a managed list with a colour
-- each, and orders match it by name rather than by id, so a Sheet import
-- can keep writing whatever the Sheet says without a foreign key
-- rejecting it. An unrecognised value still shows, just uncoloured.
CREATE TABLE IF NOT EXISTS order_types (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#e7dbcc',
  position INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Icon key from the fixed set in lib/icons.ts, chosen in Settings. A key
-- that isn't in that set falls back to a neutral tag rather than breaking,
-- same rule the rest of the icon lookups follow.
ALTER TABLE order_types ADD COLUMN IF NOT EXISTS icon TEXT;

CREATE TABLE IF NOT EXISTS expense_categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The production stages an order moves through, owner-editable in
-- Settings. Orders store the stage's `key`, not its label, so renaming a
-- stage costs nothing and cannot retype the orders that use it.
-- Two flags carry the behaviour that used to be hardcoded against the
-- names 'offer' and 'delivered'
--   counts_as_income  a quote is not a sale, so it stays out of revenue
--   is_final          finished work is archive, so the table's default
--                     stage filter leaves it out
CREATE TABLE IF NOT EXISTS production_stages (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  counts_as_income BOOLEAN NOT NULL DEFAULT true,
  is_final BOOLEAN NOT NULL DEFAULT false,
  color TEXT NOT NULL DEFAULT '#e7dbcc',
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO production_stages (key, label, position, counts_as_income, is_final, color) VALUES
  ('offer', 'Offer', 0, false, false, '#efe7dd'),
  ('queue', 'Queue', 1, true, false, '#e4e9f2'),
  ('preparing', 'Preparing', 2, true, false, '#f6d9a8'),
  ('delivered', 'Delivered', 3, true, true, '#cfe0bc')
ON CONFLICT (key) DO NOTHING;

-- What an order can be displayed on or in, each with its own price. It
-- replaced a plain `mirrors` count on the order: there is more than one
-- kind of display and they do not cost the same, and an order can carry
-- several at once
CREATE TABLE IF NOT EXISTS display_options (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Where an order is delivered to, each with its own price. An order picks
-- at most one, and can still be given a hand-typed amount instead -- see
-- orders.delivery_option_id and delivery_cost
CREATE TABLE IF NOT EXISTS delivery_options (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The owner's standard rates, one row per priced thing, used to fill an
-- order's money side as it is typed. A fixed set of keys rather than a
-- list the owner adds to, because each key is wired to a specific field
-- on the order and a new one would have nothing to price.
-- Every amount stays editable per order, so these are a starting point
-- and never a constraint.
CREATE TABLE IF NOT EXISTS prices (
  key TEXT PRIMARY KEY,
  amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO prices (key, amount) VALUES
  ('unit_100', 0), ('unit_200', 0), ('unit_500', 0), ('unit_max', 0),
  ('delivery', 0), ('waitress', 0), ('kosher', 0), ('vat_rate', 18)
ON CONFLICT (key) DO NOTHING;

-- The owner's client list, and the only place a SUMIT customer id can
-- live. SUMIT's /accounting/customers/ has create and update but no list
-- and no search, so a client that exists there can only be found again by
-- an id we stored when it was created
CREATE TABLE IF NOT EXISTS clients (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  sumit_customer_id BIGINT UNIQUE,
  notes TEXT,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- How they found us -- Instagram, a Google search, a friend, a wedding
-- they ate at. Free text and not a list: the real answer is usually a
-- sentence, and a list would force it into whichever bucket is nearest
ALTER TABLE clients ADD COLUMN IF NOT EXISTS source TEXT;

-- Every SUMIT document we have seen, mirrored locally.
--
-- A mirror rather than a live read for two reasons. /accounting/documents/
-- list/ filters by type and date only -- there is no customer filter and no
-- "modified since" -- so a per-client view has to bucket a window locally,
-- and nothing on a render path may call SUMIT, the same rule the Google
-- Sheet follows. Sync is a date window plus an upsert on document_id
-- Every call made to SUMIT, because the plan meters them: 250 a month,
-- then 0.09 ILS each. Counted here rather than asked of SUMIT, which has
-- no endpoint for it and would spend a call answering.
--
-- Failed calls are recorded too. SUMIT meters those as well -- its own log
-- shows a rejected query sitting in the month's total beside the
-- successful ones
CREATE TABLE IF NOT EXISTS sumit_api_calls (
  id BIGSERIAL PRIMARY KEY,
  called_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  endpoint TEXT NOT NULL,
  ok BOOLEAN NOT NULL,
  error TEXT
);

CREATE INDEX IF NOT EXISTS sumit_api_calls_month_idx ON sumit_api_calls (called_at);

CREATE TABLE IF NOT EXISTS sumit_documents (
  document_id BIGINT PRIMARY KEY,
  document_number BIGINT,
  type TEXT NOT NULL,
  -- revenue / collection / quote / logistics / expense, from documentBucket
  bucket TEXT NOT NULL,
  date DATE,
  due_date DATE,
  sumit_customer_id BIGINT,
  customer_name TEXT,
  client_id INTEGER REFERENCES clients(id),
  -- value is gross: SUMIT's CompanyValue includes VAT (verified against the
  -- live account -- lines plus their stated VAT equal it). net_value and
  -- vat_value come from getdetails, per revenue document, because the
  -- listing carries neither and dividing by the standard rate would be
  -- wrong for anything not standard-rated
  value NUMERIC(12, 2),
  net_value NUMERIC(12, 2),
  vat_value NUMERIC(12, 2),
  is_closed BOOLEAN,
  is_draft BOOLEAN,
  download_url TEXT,
  payment_url TEXT,
  external_reference TEXT,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sumit_documents_client_idx ON sumit_documents (client_id);
CREATE INDEX IF NOT EXISTS sumit_documents_date_idx ON sumit_documents (date);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  date DATE NOT NULL,
  customer TEXT NOT NULL,
  customer_type TEXT,
  location TEXT,
  guests INTEGER,
  delivery_cost NUMERIC(10, 2),
  mirrors INTEGER,
  total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  deposit NUMERIC(10, 2) NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'deposit', 'paid', 'comp', 'net40')),
  production_status TEXT NOT NULL DEFAULT 'queue',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- When the event starts and when the delivery is due, local clock
  -- times or null (migration 038, word for word). Only read for delivery
  -- while the order has one.
  event_time TIME,
  delivery_time TIME
);

-- Import provenance for orders brought over from the Google Sheet (see
-- sheetImport.ts). sheet_row is the 1-based row the order came from, and
-- is what makes re-import idempotent: a row already present is skipped,
-- never overwritten, so dashboard edits always win. NULL for orders
-- created in the dashboard. details/needs_review carry the Sheet's
-- free-text פירוט column and the best-effort parser's confidence flag
-- (see flavorParser.ts) so nothing is lost at import time.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS waitresses INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS kosher BOOLEAN NOT NULL DEFAULT false;

-- What the extras are charged for. Each is nullable and separate from the
-- count beside it, because how many waitresses an event needs and what
-- they cost are two different decisions, often made at different times.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS waitress_cost NUMERIC(10, 2);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS mirrors_cost NUMERIC(10, 2);

-- `mirrors` and `mirrors_cost` are legacy and unread since displays became
-- a list -- migration 012 folded each order's mirror count into an
-- order_displays row. Kept, not dropped, so that fold-in stays auditable
ALTER TABLE orders ADD COLUMN IF NOT EXISTS display_cost NUMERIC(10, 2);

-- A discount off the whole order. `discount` is read as a percentage when
-- `discount_is_percent`, and as shekels otherwise -- zero means none
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount NUMERIC(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_is_percent BOOLEAN NOT NULL DEFAULT false;

-- Which delivery option was chosen, if any. NULL with a non-null
-- delivery_cost is a hand-typed amount
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_option_id INTEGER REFERENCES delivery_options(id);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS kosher_cost NUMERIC(10, 2);

-- How VAT applies to the order, and the rate it was booked at. The rate
-- is copied onto the row rather than read from prices at display time --
-- rates change, and an order agreed at one must not silently reprice
-- when the country changes the other. 'included' is the default because
-- that is what a registered business quotes
ALTER TABLE orders ADD COLUMN IF NOT EXISTS vat_mode TEXT NOT NULL DEFAULT 'included';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5, 2) NOT NULL DEFAULT 0;

-- Which client the order belongs to. Nullable, and orders.customer stays
-- free text beside it: the same rule customer_type follows, so a Sheet
-- import can never be rejected by a name not on the list
ALTER TABLE orders ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES clients(id);

-- How the customer paid. The same owner-managed list an expense names, and
-- informational only -- no figure is computed from it, VAT included
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method_id INTEGER REFERENCES payment_methods(id);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS sheet_row INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS details TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS orders_sheet_row_idx ON orders (sheet_row) WHERE sheet_row IS NOT NULL;

-- An order's content is described along two axes, entered as two lists in
-- the order form: how it is packaged, and how the units split by flavour.
-- One row is one entry on one of those lists, never both:
--
--   packaging line  package_type_id set, flavor_id NULL, quantity = packages
--   flavour line    flavor_id set, package_type_id NULL, quantity = units
--
-- Total units come from the packaging lines alone, the flavour breakdown
-- from the flavour lines alone, so neither double-counts the other. The
-- form requires the two to agree before it will save.
-- Which displays an order carries, and how many of each. After `orders`
-- rather than beside `display_options`, because it references both and
-- migrate.mjs runs this file top to bottom: declared earlier, the foreign
-- key to a table that does not exist yet takes the statement down and the
-- table is silently missing from a database built from scratch.
CREATE TABLE IF NOT EXISTS order_displays (
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  display_option_id INTEGER NOT NULL REFERENCES display_options(id),
  quantity INTEGER NOT NULL,
  PRIMARY KEY (order_id, display_option_id)
);

CREATE TABLE IF NOT EXISTS order_content_lines (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  package_type_id INTEGER REFERENCES package_types(id),
  flavor_id INTEGER REFERENCES flavors(id),
  quantity INTEGER NOT NULL
);

ALTER TABLE order_content_lines ALTER COLUMN package_type_id DROP NOT NULL;

-- Exactly one of the two axes per row. Named so a re-run is idempotent.
ALTER TABLE order_content_lines DROP CONSTRAINT IF EXISTS order_content_lines_one_axis;
ALTER TABLE order_content_lines ADD CONSTRAINT order_content_lines_one_axis
  CHECK ((package_type_id IS NULL) <> (flavor_id IS NULL));

-- An order is a list of package lines, one per tray/box ordered, and each
-- line carries its own flavour split. That shape exists because a single
-- order routinely mixes them: two small trays of one flavour beside one
-- big tray of a four-way mix. The older order_content_lines below could
-- not express it — it held one flavour split for the whole order.
--
--   order_package_lines        one row = "2 x Small tray", quantity = packages
--   order_package_line_flavors one row = "40 units of Gin and Tonic" on that line
--
-- Units are stored, never percentages: a percentage is an input mode in
-- the form (see PackageLineEditor), and resolving it to units at entry
-- time keeps a saved order's meaning fixed when a package type's
-- units_per_package is later edited.
-- `package_price` is a preset's price, copied at the moment the preset
-- was applied. NULL means price this line per unit from the quantity
-- tiers in `prices` instead
CREATE TABLE IF NOT EXISTS order_package_lines (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  package_type_id INTEGER NOT NULL REFERENCES package_types(id),
  quantity INTEGER NOT NULL,
  package_price NUMERIC(10, 2),
  -- Display order within the order, so a re-read returns the lines in the
  -- sequence they were entered rather than by insertion id.
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS order_package_line_flavors (
  id SERIAL PRIMARY KEY,
  line_id INTEGER NOT NULL REFERENCES order_package_lines(id) ON DELETE CASCADE,
  flavor_id INTEGER NOT NULL REFERENCES flavors(id),
  units INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS order_package_lines_order_idx ON order_package_lines (order_id);
CREATE INDEX IF NOT EXISTS order_package_line_flavors_line_idx ON order_package_line_flavors (line_id);

-- Owner-editable presets ("Mix small" = a small tray of the house mix),
-- managed in Settings and offered as one-click chips in the order form.
--
-- A recipe is stored as proportions, not units, which is what lets one
-- preset serve any quantity. Applying a preset copies it into ordinary
-- editable order lines — it is a starting point, never a live link, so
-- editing a preset afterwards cannot rewrite orders already booked.
-- `price` is what one package of this preset costs. An order that uses
-- the preset copies the number onto its line, so repricing a preset never
-- changes an order already booked
CREATE TABLE IF NOT EXISTS content_presets (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  package_type_id INTEGER NOT NULL REFERENCES package_types(id),
  price NUMERIC(10, 2),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS content_preset_flavors (
  id SERIAL PRIMARY KEY,
  preset_id INTEGER NOT NULL REFERENCES content_presets(id) ON DELETE CASCADE,
  flavor_id INTEGER NOT NULL REFERENCES flavors(id),
  -- Percent of the preset's package. The set is expected to total 100,
  -- enforced in the form rather than here, so a half-finished recipe can
  -- still be saved and come back to.
  share NUMERIC(6, 3) NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS content_preset_flavors_preset_idx ON content_preset_flavors (preset_id);

-- LEGACY, superseded by order_package_lines above — nothing reads this
-- table anymore. It held an order's content as two independent lists
-- (packaging on one axis, flavours on the other), which could not say
-- which flavours went in which tray. The 003 migration folded every row
-- into the new per-line shape. Kept rather than dropped so that fold-in
-- stays auditable, same as order_overrides below.
--
--   packaging line  package_type_id set, flavor_id NULL, quantity = packages
--   flavour line    flavor_id set, package_type_id NULL, quantity = units
CREATE TABLE IF NOT EXISTS order_content_lines (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  package_type_id INTEGER REFERENCES package_types(id),
  flavor_id INTEGER REFERENCES flavors(id),
  quantity INTEGER NOT NULL
);

ALTER TABLE order_content_lines ALTER COLUMN package_type_id DROP NOT NULL;

-- Exactly one of the two axes per row. Named so a re-run is idempotent.
ALTER TABLE order_content_lines DROP CONSTRAINT IF EXISTS order_content_lines_one_axis;
ALTER TABLE order_content_lines ADD CONSTRAINT order_content_lines_one_axis
  CHECK ((package_type_id IS NULL) <> (flavor_id IS NULL));

-- LEGACY, retained for history only — nothing reads this table anymore.
-- It dates from when pages read the Sheet live on every render and a
-- Sheet row had no DB row to edit, so dashboard edits were stored here
-- as field-level overrides keyed "sheet:<row-number>". Orders are now
-- imported into `orders` on demand instead (see sheetImport.ts), and the
-- first import folded every override recorded here into the imported row.
-- Kept rather than dropped so that fold-in remains auditable.
CREATE TABLE IF NOT EXISTS order_overrides (
  order_key TEXT PRIMARY KEY,
  customer TEXT,
  customer_type TEXT,
  location TEXT,
  guests INTEGER,
  delivery_cost NUMERIC(10, 2),
  mirrors INTEGER,
  total_amount NUMERIC(10, 2),
  deposit NUMERIC(10, 2),
  payment_status TEXT
    CHECK (payment_status IS NULL OR payment_status IN ('unpaid', 'deposit', 'paid', 'comp', 'net40')),
  production_status TEXT
    CHECK (production_status IS NULL OR production_status IN ('queue', 'preparing', 'delivered')),
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Expense amounts imported from the Sheet's expense-tracking tab. The
-- Sheet stores each category as a loose stack of amounts with no per-row
-- date or description (see CLAUDE.md), so one row here is one
-- (month, category, amount) cell — the finest grain the source actually
-- has. sheet_key is that cell's coordinates, and makes re-import
-- idempotent the same way orders.sheet_row does. Kept separate from
-- `expenses` because these are not itemized and can't be edited: the
-- Expenses page badges them as legacy totals rather than pretending they
-- are real line items.
CREATE TABLE IF NOT EXISTS legacy_expense_items (
  id SERIAL PRIMARY KEY,
  sheet_key TEXT NOT NULL UNIQUE,
  month INTEGER NOT NULL,
  category_name TEXT NOT NULL,
  amount NUMERIC(10, 2) NOT NULL,
  -- Best-effort match from a Sheet cell comment. See financials.ts's
  -- SheetExpenseItem for why it is only ever an unverified guess.
  -- (Avoid semicolons in this file's comments — migrate.mjs splits
  -- statements on them, so one inside a comment truncates a statement.)
  description TEXT,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  date DATE NOT NULL,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  amount NUMERIC(10, 2) NOT NULL,
  payment_method_id INTEGER REFERENCES payment_methods(id),
  staff_id INTEGER REFERENCES staff(id),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The same two columns an order carries, for the same reason: a receipt
-- from a registered supplier has VAT inside it, one from an unregistered
-- supplier has none, and the amount alone says nothing about which
-- Provenance for an expense brought over from the Sheet, and what makes
-- migration 018 re-runnable. NULL for one entered in the dashboard.
-- An imported expense is an ordinary editable row like any other -- the
-- Sheet is not the record any more
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS sheet_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS expenses_sheet_key_idx ON expenses (sheet_key) WHERE sheet_key IS NOT NULL;

ALTER TABLE expenses ADD COLUMN IF NOT EXISTS vat_mode TEXT NOT NULL DEFAULT 'included';
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5, 2) NOT NULL DEFAULT 0;

-- Who the money went to. Free text and not a list: a supplier is named on
-- a receipt, not chosen from the owner's lists, and a one-off shop must
-- never be a reason a row cannot be saved. `note` is the description of
-- what was bought and nothing else -- the two answer different questions
-- and were one field for as long as there was only one of them.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS business TEXT;

-- The SUMIT supplier document an expense was made from (migration 043, word
-- for word). The index covers deleted rows too, so a deleted import is not
-- booked again.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS sumit_document_id BIGINT;
CREATE UNIQUE INDEX IF NOT EXISTS expenses_sumit_document_idx ON expenses (sumit_document_id) WHERE sumit_document_id IS NOT NULL;

-- When the row last changed, so a save can tell whether it is writing over
-- someone else's edit. Two people work this dashboard and a save writes the
-- whole row, so without this the later save silently wins -- see
-- scripts/migrate-023-stale-save-guard.sql
ALTER TABLE orders ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now();
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now();

-- Deleting puts a row aside rather than destroying it: the row keeps its
-- id, so its lines, its client and any SUMIT document still point at the
-- same order when it comes back. Every read filters deleted_at IS NULL --
-- except the Sheet importer, which must see deleted rows or it would
-- re-import an order that was deleted on purpose
-- (scripts/migrate-024-soft-delete.sql)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ(3);
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ(3);
CREATE INDEX IF NOT EXISTS orders_live_idx ON orders (date DESC) WHERE deleted_at IS NULL;

-- Who changed the row last, as a name rather than a staff id: it records
-- who did it at the time, and should keep saying that if the person is
-- later renamed (scripts/migrate-025-edited-by.sql)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now();
ALTER TABLE clients ADD COLUMN IF NOT EXISTS updated_by TEXT;
CREATE INDEX IF NOT EXISTS expenses_live_idx ON expenses (date DESC) WHERE deleted_at IS NULL;

-- The safety net, in two halves.
--
-- row_revisions is an append-only record of every insert, update and
-- delete on the tables that hold real data, written by database triggers
-- rather than by the app -- so there is no write path that can forget,
-- including a batch action and a statement typed into the database
-- console. db_snapshots is a nightly copy of everything, kept 14 deep.
--
-- The tables are here so a database built from scratch has them. The
-- triggers and the undo_txid() function are NOT: migrate.mjs splits this
-- file on semicolons, which would cut a plpgsql body in half. They live
-- in scripts/migrate-026-row-revisions.sql, which is run whole.
--
-- THESE TWO TABLE DECLARATIONS ARE ALSO IN THAT MIGRATION, WORD FOR WORD,
-- AND HAVE TO STAY THAT WAY. An existing database gets them from the
-- migration and a new one from this file, both as CREATE TABLE IF NOT
-- EXISTS -- so whichever ran first wins and the other is a silent no-op.
-- Two copies that drift means which constraints a database ends up with
-- depends on the order somebody happened to run two files in
CREATE TABLE IF NOT EXISTS row_revisions (
  id BIGSERIAL PRIMARY KEY,
  txid BIGINT NOT NULL,
  recorded_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  table_name TEXT NOT NULL,
  row_key JSONB NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('insert', 'update', 'delete')),
  before JSONB,
  after JSONB,
  changed_by TEXT
);
CREATE INDEX IF NOT EXISTS row_revisions_recorded_idx ON row_revisions (recorded_at DESC);
CREATE INDEX IF NOT EXISTS row_revisions_txid_idx ON row_revisions (txid);
CREATE INDEX IF NOT EXISTS row_revisions_row_idx ON row_revisions (table_name, row_key);

CREATE TABLE IF NOT EXISTS db_snapshots (
  id SERIAL PRIMARY KEY,
  taken_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  app_version TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'nightly',
  row_counts JSONB NOT NULL,
  bytes INTEGER NOT NULL,
  data JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS db_snapshots_taken_idx ON db_snapshots (taken_at DESC);

-- An expense that repeats every month: the flag, and which series a row
-- belongs to (scripts/migrate-028-recurring-expenses.sql). The unique
-- index is what keeps a series to one row per month, and it covers
-- deleted rows on purpose -- deleting a generated row has to mean "not
-- this month", not "make it again tonight"
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS recurring BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS recurring_series INTEGER REFERENCES expenses(id);
CREATE UNIQUE INDEX IF NOT EXISTS expenses_recurring_month_idx
  ON expenses (recurring_series, (date_trunc('month', date::timestamp)))
  WHERE recurring_series IS NOT NULL;
CREATE INDEX IF NOT EXISTS expenses_recurring_series_idx
  ON expenses (recurring_series, date DESC, id DESC)
  WHERE recurring_series IS NOT NULL;

-- The shared to-do list (scripts/migrate-029-tasks.sql). This declaration
-- and its migration's are repeated word for word, both IF NOT EXISTS, so
-- whichever ran first wins and the other is a no-op -- keep them
-- identical, for the reason row_revisions states above
CREATE TABLE IF NOT EXISTS tasks (
  id SERIAL PRIMARY KEY,
  -- Free text, like an expense's business or an order's customer: what
  -- needs doing is a sentence, and a list of allowed sentences is not a
  -- thing that exists.
  title TEXT NOT NULL,
  -- Who it is for, or nobody. A real reference rather than a name,
  -- unlike `updated_by` beside it: this is a person the task is *about*
  -- and should follow them if they are renamed, which is exactly the
  -- distinction `expenses.staff_id` already draws.
  staff_id INTEGER REFERENCES staff(id),
  -- When it was ticked, not whether. The timestamp is what sorts the done
  -- ones so the most recently finished sits at the top of them, and
  -- unticking is simply setting it back to NULL.
  done_at TIMESTAMPTZ(3),
  -- Who ticked it. A name for the reason updated_by is a name everywhere
  -- else -- it records who did it at the time.
  done_by TEXT,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_by TEXT,
  -- Put aside rather than destroyed, like an order or an expense, so the
  -- Undo beside "Task deleted" brings back the same row
  deleted_at TIMESTAMPTZ(3),
  -- The week plan (migration 043): the day and the hours a task is put
  -- on, all optional -- a task with no day is an ordinary to-do
  plan_date DATE,
  start_time TIME,
  end_time TIME
);

-- The list's own order: open first, newest at the top of each half.
CREATE INDEX IF NOT EXISTS tasks_open_idx ON tasks (done_at NULLS FIRST, created_at DESC)
  WHERE deleted_at IS NULL;

-- The week plan's days (migration 043)
CREATE INDEX IF NOT EXISTS tasks_plan_date_idx ON tasks (plan_date)
  WHERE deleted_at IS NULL AND plan_date IS NOT NULL;

-- Which "what's new" popups each login has already dismissed. A table of
-- its own rather than a column on staff, because staff is watched by
-- row_revisions and every dismissal would otherwise land in the change log
-- as an edit to somebody's account. Not watched itself: a dismissed
-- popup is not data anyone restores. See
-- scripts/migrate-032-announcement-views.sql
CREATE TABLE IF NOT EXISTS announcement_views (
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  announcement_id TEXT NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (staff_id, announcement_id)
);

-- Ingredients, recipes and stock. See scripts/migrate-034-ingredients.sql
-- for the reasoning. Stock is counted by hand, never deducted.
CREATE TABLE IF NOT EXISTS ingredients (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'ml' CHECK (unit IN ('ml', 'g', 'pcs')),
  pack_size NUMERIC(12, 3) NOT NULL DEFAULT 1 CHECK (pack_size > 0),
  pack_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (pack_price >= 0),
  on_hand NUMERIC(12, 3) CHECK (on_hand >= 0),
  counted_at TIMESTAMPTZ(3),
  counted_by TEXT,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS flavor_recipes (
  flavor_id INTEGER PRIMARY KEY REFERENCES flavors(id) ON DELETE CASCADE,
  batch_units INTEGER NOT NULL DEFAULT 1 CHECK (batch_units > 0),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS flavor_recipe_items (
  flavor_id INTEGER NOT NULL REFERENCES flavor_recipes(flavor_id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  amount NUMERIC(12, 3) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (flavor_id, ingredient_id)
);

CREATE INDEX IF NOT EXISTS flavor_recipe_items_ingredient_idx ON flavor_recipe_items (ingredient_id);

-- Sign-in attempts, for the app's own brute-force throttle. See
-- scripts/migrate-035-login-attempts.sql and src/lib/loginThrottle.ts.
CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  ip TEXT NOT NULL,
  ok BOOLEAN NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS login_attempts_at_idx ON login_attempts (at);

-- Each admin's own Google Calendar, kept in step with the orders (migration
-- 037, word for word). refresh_token is a credential, so it is stripped
-- from downloaded backups and this table is not watched by row_revisions.
CREATE TABLE IF NOT EXISTS calendar_connections (
  staff_id INTEGER PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
  google_email TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  refresh_token TEXT,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A fingerprint of the event last written for each order, per admin, so a
-- sync writes only what changed. No foreign key to orders, so a vanished
-- order can still be found here and its event taken down.
CREATE TABLE IF NOT EXISTS calendar_events (
  staff_id INTEGER NOT NULL REFERENCES calendar_connections(staff_id) ON DELETE CASCADE,
  order_id INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (staff_id, order_id)
);

-- Payment links, a SUMIT payment page per request (migration 039, word for
-- word). token is the customer's URL and the payment's ExternalIdentifier.
CREATE TABLE IF NOT EXISTS payment_links (
  id SERIAL PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  order_id INTEGER REFERENCES orders(id),
  kind TEXT NOT NULL CHECK (kind IN ('deposit', 'balance', 'full', 'custom', 'sale')),
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  sumit_url TEXT,
  sumit_expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  sumit_payment_id BIGINT,
  sumit_document_id BIGINT,
  paid_amount NUMERIC(10, 2),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  created_by TEXT,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_by TEXT
);

CREATE INDEX IF NOT EXISTS payment_links_order_idx ON payment_links (order_id);

-- Events and what they sell (migration 040, word for word). Sales come later.
CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  date DATE NOT NULL,
  starts_at TIME,
  ends_at TIME,
  location TEXT NOT NULL DEFAULT '',
  pay_mode TEXT NOT NULL DEFAULT 'both' CHECK (pay_mode IN ('staff', 'self', 'both')),
  qr_mode TEXT NOT NULL DEFAULT 'product' CHECK (qr_mode IN ('product', 'stall')),
  count_stock BOOLEAN NOT NULL DEFAULT true,
  seller_ids INTEGER[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_by TEXT,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS event_products (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  preset_id INTEGER NOT NULL REFERENCES content_presets(id),
  price NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
  brought INTEGER CHECK (brought IS NULL OR brought >= 0),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, preset_id)
);

CREATE TABLE IF NOT EXISTS event_deals (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('bundle', 'percent', 'free', 'price')),
  min_qty INTEGER NOT NULL DEFAULT 1 CHECK (min_qty >= 1),
  price NUMERIC(10, 2) CHECK (price IS NULL OR price >= 0),
  percent NUMERIC(5, 2) CHECK (percent IS NULL OR (percent > 0 AND percent <= 100)),
  preset_ids INTEGER[] NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS event_deals_event_idx ON event_deals (event_id);


-- One row per customer served at an event (migration 041, word for word).
CREATE TABLE IF NOT EXISTS event_sales (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  items JSONB NOT NULL DEFAULT '[]',
  subtotal NUMERIC(10, 2) NOT NULL DEFAULT 0,
  discount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  total NUMERIC(10, 2) NOT NULL DEFAULT 0,
  deal TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL CHECK (method IN ('card', 'cash')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  payment_link_id INTEGER REFERENCES payment_links(id),
  seller TEXT,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS event_sales_event_idx ON event_sales (event_id);
CREATE INDEX IF NOT EXISTS event_sales_link_idx ON event_sales (payment_link_id);

-- The self-service shop's address and the proof screen's tap (migration 042, word for word).
ALTER TABLE events ADD COLUMN IF NOT EXISTS public_token TEXT;
UPDATE events SET public_token = substr(md5(random()::text || id::text || clock_timestamp()::text), 1, 20)
 WHERE public_token IS NULL;
ALTER TABLE events ALTER COLUMN public_token SET DEFAULT substr(md5(random()::text || clock_timestamp()::text), 1, 20);
ALTER TABLE events ALTER COLUMN public_token SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS events_public_token_idx ON events (public_token);

ALTER TABLE event_sales ADD COLUMN IF NOT EXISTS handed_at TIMESTAMPTZ;

-- The week plan's working hours per day (v0.106.1, migration 044) -- one
-- row per day that has a figure, drawn above that day's tasks
CREATE TABLE IF NOT EXISTS plan_days (
  day DATE PRIMARY KEY,
  hours NUMERIC(4, 2) NOT NULL CHECK (hours > 0 AND hours <= 24),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_by TEXT
);

-- One order per website order (migration 045, word for word) -- the
-- intake claims the site's id here before it creates anything
CREATE TABLE IF NOT EXISTS site_order_claims (
  site_order_id TEXT PRIMARY KEY,
  order_id INTEGER REFERENCES orders(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A SUMIT payment pays one link (migration 045 builds it only when no two
-- links already share an id)
CREATE UNIQUE INDEX IF NOT EXISTS payment_links_sumit_payment_idx
  ON payment_links (sumit_payment_id) WHERE sumit_payment_id IS NOT NULL;
