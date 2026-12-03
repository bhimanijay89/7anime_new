-- ==============================================================================
-- 7Anime — Staging Validation 03: Read-Only Post-Migration Verification
-- Run AFTER 02-apply-migration.sql in your Supabase STAGING project.
-- Captures actual pg_get_expr() output and verifies constraints, trigger, and ACLs.
-- ==============================================================================

-- 1. Verify uq_profiles_username_lower definition & capture ACTUAL pg_get_expr() output
SELECT
  c.relname AS index_name,
  i.indisunique AS is_unique,
  i.indnkeyatts AS key_count,
  i.indisvalid AS is_valid,
  (tn.nspname = 'public' AND t.relname = 'profiles') AS on_public_profiles,
  pg_catalog.pg_get_indexdef(c.oid) AS actual_indexdef,
  pg_catalog.pg_get_expr(i.indexprs, i.indrelid) AS actual_indexprs,
  pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS actual_indpred
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_index i ON i.indexrelid = c.oid
JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
JOIN pg_catalog.pg_namespace tn ON tn.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'uq_profiles_username_lower';

-- 2. Confirm legacy exact-case profiles_username_key constraint is removed
SELECT
  COUNT(*) AS remaining_legacy_username_constraints
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = rel.relnamespace
WHERE nsp.nspname = 'public'
  AND rel.relname = 'profiles'
  AND con.conname = 'profiles_username_key';

-- 3. Verify on_auth_user_created trigger exists on auth.users and is enabled ('O' = origin/enabled)
SELECT
  tg.tgname AS trigger_name,
  tg.tgenabled AS enabled_flag,
  pg_catalog.pg_get_triggerdef(tg.oid) AS trigger_definition
FROM pg_catalog.pg_trigger tg
JOIN pg_catalog.pg_class tbl ON tbl.oid = tg.tgrelid
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = tbl.relnamespace
WHERE nsp.nspname = 'auth'
  AND tbl.relname = 'users'
  AND tg.tgname = 'on_auth_user_created'
  AND NOT tg.tgisinternal;

-- 4. Verify public.handle_new_user() SECURITY DEFINER, empty search_path, and privileges
SELECT
  p.proname AS function_name,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_settings,
  ('search_path=""' = ANY(COALESCE(p.proconfig, ARRAY[]::text[]))) AS has_exact_empty_search_path,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
  EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
    WHERE acl.grantee = 0
      AND acl.privilege_type = 'EXECUTE'
  ) AS public_execute
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'handle_new_user';
