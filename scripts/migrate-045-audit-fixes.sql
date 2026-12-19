-- Migration 045 (v0.107): what the full audit's fixes ask of the database.
--
-- Idempotent: run it as often as you like. The code works before it is
-- run -- the website's order intake simply has no duplicate guard until
-- then, and a payment id can still be claimed twice by two links (the
-- code refuses that on its own; this makes the database refuse it too).

-- 1. One order per website order, even when the site sends it twice at
--    once. The intake writes its claim here before it creates anything.
CREATE TABLE IF NOT EXISTS site_order_claims (
  site_order_id TEXT PRIMARY KEY,
  order_id INTEGER REFERENCES orders(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. A SUMIT payment pays one link. Built only when no two links already
--    share a payment id -- if some do, the notice says so and nothing
--    fails, and the code keeps refusing new duplicates by itself.
DO $$
BEGIN
  IF EXISTS (
    SELECT sumit_payment_id FROM payment_links
    WHERE sumit_payment_id IS NOT NULL
    GROUP BY sumit_payment_id HAVING count(*) > 1
  ) THEN
    RAISE NOTICE 'Two payment links share a SUMIT payment id, so payment_links_sumit_payment_idx was not built. Look at them first.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS payment_links_sumit_payment_idx
      ON payment_links (sumit_payment_id) WHERE sumit_payment_id IS NOT NULL;
  END IF;
END $$;

-- 3. The week plan's index, for a database built from schema.sql before
--    it carried one (migration 043 adds it to every other).
CREATE INDEX IF NOT EXISTS tasks_plan_date_idx ON tasks (plan_date)
  WHERE deleted_at IS NULL AND plan_date IS NOT NULL;

-- 4. The change log's triggers on every table that should carry one.
--    Migrations 029 and 034 attached theirs only if 026 had already been
--    run, and a database rebuilt from schema.sql has none at all -- so a
--    table can be quietly unwatched. Re-attaching is harmless: watch_table
--    drops the trigger before creating it. Skipped while 026 has not run.
DO $$
DECLARE
  t RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'watch_table') THEN
    RAISE NOTICE 'Migration 026 has not been run, so no change-log triggers were attached. Run 026, then this again.';
    RETURN;
  END IF;
  FOR t IN
    SELECT * FROM (VALUES
      ('orders', ARRAY['id']), ('order_package_lines', ARRAY['id']),
      ('order_package_line_flavors', ARRAY['id']),
      ('order_displays', ARRAY['order_id', 'display_option_id']),
      ('expenses', ARRAY['id']), ('clients', ARRAY['id']), ('flavors', ARRAY['id']),
      ('package_types', ARRAY['id']), ('order_types', ARRAY['id']),
      ('payment_methods', ARRAY['id']), ('expense_categories', ARRAY['id']),
      ('production_stages', ARRAY['id']), ('display_options', ARRAY['id']),
      ('delivery_options', ARRAY['id']), ('content_presets', ARRAY['id']),
      ('content_preset_flavors', ARRAY['id']), ('prices', ARRAY['key']),
      ('staff', ARRAY['id']), ('tasks', ARRAY['id']), ('ingredients', ARRAY['id']),
      ('flavor_recipes', ARRAY['flavor_id']),
      ('flavor_recipe_items', ARRAY['flavor_id', 'ingredient_id']),
      ('payment_links', ARRAY['id']), ('events', ARRAY['id']),
      ('event_products', ARRAY['event_id', 'preset_id']), ('event_deals', ARRAY['id']),
      ('event_sales', ARRAY['id']), ('plan_days', ARRAY['day'])
    ) AS w(name, keys)
  LOOP
    IF to_regclass(t.name) IS NOT NULL THEN
      PERFORM watch_table(t.name, VARIADIC t.keys);
    END IF;
  END LOOP;
END $$;
