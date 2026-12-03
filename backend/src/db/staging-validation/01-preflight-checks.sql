-- ==============================================================================
-- 7Anime — Staging Validation 01: Read-Only Preflight Checks
-- Run FIRST in a SEPARATE Supabase STAGING project (SQL Editor).
-- Never run mutations here; all queries are strictly read-only SELECT checks.
-- ==============================================================================

-- 1. Confirm current database context (verify you are in STAGING, not production)
SELECT
  current_database() AS database_name,
  current_user AS sql_role,
  version() AS postgresql_version;

-- 2. Verify prerequisite tables, columns, roles, and extensions
SELECT
  EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'auth' AND table_name = 'users'
  ) AS has_auth_users,
  EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'profiles'
  ) AS has_public_profiles,
  EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') AS has_role_anon,
  EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') AS has_role_authenticated,
  EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pgcrypto') AS has_pgcrypto,
  EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'uuid-ossp') AS has_uuid_ossp,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'auth' AND table_name = 'users'
    ) THEN pg_catalog.has_table_privilege(current_user, 'auth.users', 'INSERT')
    ELSE FALSE
  END AS can_insert_auth_users;

-- 3. Check normalized username duplicates under LOWER(BTRIM(username))
-- Must return 0 rows before 02-apply-migration.sql can create uq_profiles_username_lower.
SELECT
  pg_catalog.lower(pg_catalog.btrim(username)) AS normalized_username,
  pg_catalog.count(*) AS duplicate_count,
  pg_catalog.array_agg(id ORDER BY created_at ASC) AS profile_ids
FROM public.profiles
WHERE NULLIF(pg_catalog.btrim(username), '') IS NOT NULL
GROUP BY pg_catalog.lower(pg_catalog.btrim(username))
HAVING pg_catalog.count(*) > 1;

-- 4. Inspect username NULL / whitespace-only summary (non-blocking diagnostic)
SELECT
  COUNT(*) AS total_profiles,
  COUNT(*) FILTER (WHERE username IS NULL) AS null_usernames,
  COUNT(*) FILTER (WHERE username IS NOT NULL AND NULLIF(pg_catalog.btrim(username), '') IS NULL) AS whitespace_only_usernames
FROM public.profiles;

-- 5. Inspect existing constraints on public.profiles (expect profiles_pkey and profiles_username_key before migration)
SELECT
  con.conname AS constraint_name,
  con.contype AS constraint_type,
  pg_catalog.pg_get_constraintdef(con.oid) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = rel.relnamespace
WHERE nsp.nspname = 'public'
  AND rel.relname = 'profiles'
ORDER BY con.conname;

-- 6. Inspect existing indexes on public.profiles
SELECT
  idx_cls.relname AS index_name,
  ind.indisunique AS is_unique,
  ind.indnkeyatts AS key_count,
  pg_catalog.pg_get_indexdef(idx_cls.oid) AS index_definition,
  pg_catalog.pg_get_expr(ind.indexprs, ind.indrelid) AS index_expression,
  pg_catalog.pg_get_expr(ind.indpred, ind.indrelid) AS partial_predicate
FROM pg_catalog.pg_index ind
JOIN pg_catalog.pg_class tbl ON tbl.oid = ind.indrelid
JOIN pg_catalog.pg_namespace tbl_ns ON tbl_ns.oid = tbl.relnamespace
JOIN pg_catalog.pg_class idx_cls ON idx_cls.oid = ind.indexrelid
WHERE tbl_ns.nspname = 'public'
  AND tbl.relname = 'profiles'
ORDER BY idx_cls.relname;

-- 7. Inspect current on_auth_user_created trigger and public.handle_new_user() function
SELECT
  tg.tgname AS trigger_name,
  tg.tgenabled AS trigger_enabled_mode,
  pg_catalog.pg_get_triggerdef(tg.oid) AS trigger_definition
FROM pg_catalog.pg_trigger tg
JOIN pg_catalog.pg_class tbl ON tbl.oid = tg.tgrelid
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = tbl.relnamespace
WHERE nsp.nspname = 'auth'
  AND tbl.relname = 'users'
  AND tg.tgname = 'on_auth_user_created'
  AND NOT tg.tgisinternal;

SELECT
  p.proname AS function_name,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_settings,
  pg_catalog.pg_get_functiondef(p.oid) AS function_definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'handle_new_user';
