-- F-6: post-setup guard. Run this after ANY fresh database setup (and after
-- every migration batch). It RAISES AN ERROR, so a run that prints
-- "verify_no_public_policies: OK" is a pass and anything else is a fail.
-- Read-only: it changes nothing. Safe to run in the Supabase SQL editor or via
--   python backend/scripts/verify_rls.py "<postgres connection string>"
--
-- Why it exists: the correct migration order is spread across two folders and
-- only written down in the README, and some files are order-sensitive. Applying
-- them wrongly (or re-running an old file) can silently bring back a policy that
-- lets the public key read every coupon code, or every draft/unapproved product.
-- This catches that regression without touching migration structure.
--
-- Fails if ANY of these hold:
--   1. a policy on public.coupons or public.products that applies to
--      public / anon / authenticated and is unconditionally true, in its USING
--      clause or its WITH CHECK clause (so reads AND writes are covered);
--   2. row-level security is OFF on coupons, products or the other catalog
--      tables (README section 7: rls_catalog_readonly.sql can leave it off).
--
-- Deliberately NOT flagged: the catalog's other tables (categories,
-- product_images, collections, ...) legitimately have public
-- read policies, and products keeps "public_read_approved_products", whose
-- condition is a real filter (approved + active + not deleted), not `true`.

do $verify$
declare
  v_open   text;
  v_no_rls text;
begin
  -- 1. unconditionally-true policies reachable by the public key
  select string_agg(
           format('  %I.%I: policy "%s" (%s, roles %s) is always true',
                  schemaname, tablename, policyname, cmd, roles::text),
           E'\n' order by tablename, policyname)
    into v_open
    from pg_policies
   where schemaname = 'public'
     and tablename in ('coupons', 'products')
     and roles && array['public', 'anon', 'authenticated']::name[]
     and (
          regexp_replace(lower(coalesce(qual, '')),       '[()[:space:]]', '', 'g') in ('true', '1=1')
       or regexp_replace(lower(coalesce(with_check, '')), '[()[:space:]]', '', 'g') in ('true', '1=1')
     );

  if v_open is not null then
    raise exception E'verify_no_public_policies: FAILED - open policy found:\n%', v_open;
  end if;

  -- 2. row-level security must be on for the tables the public key can reach
  select string_agg(format('  public.%I has row-level security OFF', c.relname), E'\n' order by c.relname)
    into v_no_rls
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and c.relname in ('coupons', 'products', 'categories', 'product_images',
                       'collections', 'collection_products')
     and not c.relrowsecurity;

  if v_no_rls is not null then
    raise exception E'verify_no_public_policies: FAILED - row-level security is off:\n%', v_no_rls;
  end if;

  raise notice 'verify_no_public_policies: OK - no open policy on coupons/products, RLS on for the catalog tables';
end
$verify$;
