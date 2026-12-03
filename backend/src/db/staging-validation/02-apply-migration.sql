-- ==============================================================================
-- 7Anime — Staging Validation 02: Apply Migration
-- Exact copy of backend/src/db/auth-email-otp-profiles-migration.sql.
-- Execute ONLY in your isolated Supabase STAGING project after 01-preflight-checks.sql.
-- Re-run a second time during staging validation to verify idempotency.
-- ==============================================================================

-- ==============================================================================
-- 7Anime — Case-Insensitive Username Uniqueness & Trigger Hardening (FOR REVIEW)
-- Target: public.profiles, public.handle_new_user(), and auth.users trigger
-- Safe to re-run: YES (verifies existing index compatibility, aborts safely on
--                 duplicates or incompatible index, replaces function/trigger cleanly)
-- Does NOT modify existing public.profiles or auth.users rows.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 0. Manual Pre-Check Query (optional inspection before running migration)
-- Identifies any existing profiles whose normalized usernames collide under
-- LOWER(BTRIM(username)) so an operator can resolve them intentionally.
-- ------------------------------------------------------------------------------
-- SELECT
--   pg_catalog.lower(pg_catalog.btrim(username)) AS normalized_username,
--   pg_catalog.count(*) AS duplicate_count,
--   pg_catalog.array_agg(id ORDER BY created_at ASC) AS profile_ids
-- FROM public.profiles
-- WHERE NULLIF(pg_catalog.btrim(username), '') IS NOT NULL
-- GROUP BY pg_catalog.lower(pg_catalog.btrim(username))
-- HAVING pg_catalog.count(*) > 1;

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Existing Index Verification Guard & Duplicate Pre-Check (non-destructive)
-- - If uq_profiles_username_lower already exists, verify it is a single-key
--   UNIQUE index on public.profiles with expression LOWER(BTRIM(username))
--   and partial predicate NULLIF(BTRIM(username), '') IS NOT NULL.
-- - Abort with a clear exception if an incompatible index already exists.
-- - Verify no duplicate normalized usernames exist in public.profiles.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_relkind          "char";
  v_is_unique        BOOLEAN;
  v_indnatts         SMALLINT;
  v_on_profiles      BOOLEAN;
  v_index_def        TEXT;
  v_raw_expr         TEXT;
  v_raw_pred         TEXT;
  v_norm_expr        TEXT;
  v_norm_pred        TEXT;
  v_dup_count        INTEGER;
BEGIN
  SELECT c.relkind
  INTO v_relkind
  FROM pg_catalog.pg_class c
  INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'uq_profiles_username_lower';

  IF v_relkind IS NOT NULL THEN
    IF v_relkind <> 'i' THEN
      RAISE EXCEPTION
        'Migration aborted: public.uq_profiles_username_lower exists with relkind %, expected an index (''i'').',
        v_relkind;
    END IF;

    SELECT
      i.indisunique,
      i.indnatts,
      (tn.nspname = 'public' AND t.relname = 'profiles'),
      pg_catalog.pg_get_indexdef(c.oid),
      pg_catalog.pg_get_expr(i.indexprs, i.indrelid),
      pg_catalog.pg_get_expr(i.indpred, i.indrelid)
    INTO
      v_is_unique,
      v_indnatts,
      v_on_profiles,
      v_index_def,
      v_raw_expr,
      v_raw_pred
    FROM pg_catalog.pg_class c
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    INNER JOIN pg_catalog.pg_index i ON i.indexrelid = c.oid
    INNER JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
    INNER JOIN pg_catalog.pg_namespace tn ON tn.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'uq_profiles_username_lower'
      AND c.relkind = 'i';

    v_norm_expr := pg_catalog.regexp_replace(
      pg_catalog.replace(
        pg_catalog.replace(pg_catalog.lower(COALESCE(v_raw_expr, '')), 'pg_catalog.', ''),
        '::text',
        ''
      ),
      '\s+',
      '',
      'g'
    );

    v_norm_pred := pg_catalog.regexp_replace(
      pg_catalog.replace(
        pg_catalog.replace(pg_catalog.lower(COALESCE(v_raw_pred, '')), 'pg_catalog.', ''),
        '::text',
        ''
      ),
      '\s+',
      '',
      'g'
    );

    IF COALESCE(v_is_unique, FALSE) IS NOT TRUE
       OR COALESCE(v_indnatts, 0) <> 1
       OR COALESCE(v_on_profiles, FALSE) IS NOT TRUE
       OR v_norm_expr NOT IN (
         'lower(btrim(username))',
         '(lower(btrim(username)))'
       )
       OR v_norm_pred NOT IN (
         'nullif(btrim(username),'''')isnotnull',
         '(nullif(btrim(username),'''')isnotnull)',
         '(nullif(btrim(username),''''))isnotnull',
         '((nullif(btrim(username),''''))isnotnull)'
       ) THEN
      RAISE EXCEPTION
        'Migration aborted: existing index public.uq_profiles_username_lower has an incompatible definition (%). Expected UNIQUE index on public.profiles (LOWER(BTRIM(username))) WHERE NULLIF(BTRIM(username), '''') IS NOT NULL.',
        COALESCE(v_index_def, '<unknown>');
    END IF;
  END IF;

  SELECT pg_catalog.count(*)
  INTO v_dup_count
  FROM (
    SELECT 1
    FROM public.profiles
    WHERE NULLIF(pg_catalog.btrim(username), '') IS NOT NULL
    GROUP BY pg_catalog.lower(pg_catalog.btrim(username))
    HAVING pg_catalog.count(*) > 1
  ) AS duplicates;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION
      'Migration aborted: % duplicate normalized username group(s) exist in public.profiles under LOWER(BTRIM(username)). Resolve duplicates manually before creating uq_profiles_username_lower.',
      v_dup_count;
  END IF;
END
$$;

-- ------------------------------------------------------------------------------
-- 2. Case-Insensitive Normalized Unique Username Index
-- Matches the exact normalization rule verified above and used in handle_new_user():
--   LOWER(BTRIM(username)), ignoring NULL or whitespace-only values.
-- Once live, drop the weaker exact-case profiles_username_key constraint (if present)
-- so all username collisions consistently report CONSTRAINT_NAME = uq_profiles_username_lower.
-- ------------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_username_lower
  ON public.profiles (pg_catalog.lower(pg_catalog.btrim(username)))
  WHERE NULLIF(pg_catalog.btrim(username), '') IS NOT NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_username_key;

-- ------------------------------------------------------------------------------
-- 3. Hardened Auth Signup Profile Trigger Function
-- Preserves existing metadata fallback mappings:
--   - username:    raw_user_meta_data->>'username' -> split_part(email, '@', 1)
--   - displayName: displayName -> full_name -> split_part(email, '@', 1)
--   - avatar_url:  avatar_url -> picture -> NULL
-- Behavior guarantees:
--   - SET search_path = '' with schema-qualified object & pg_catalog references
--   - Preserves ON CONFLICT (id) DO NOTHING
--   - Explicit user-selected usernames fail safely on unique_violation (no silent rename)
--   - OAuth-generated usernames retry ONLY when GET STACKED DIAGNOSTICS shows
--     CONSTRAINT_NAME = 'uq_profiles_username_lower', up to v_max_attempts (5),
--     and re-raise unrelated unique violations untouched.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_requested_username TEXT;
  v_email_prefix       TEXT;
  v_base_username      TEXT;
  v_candidate_username TEXT;
  v_display_name       TEXT;
  v_avatar_url         TEXT;
  v_suffix             TEXT;
  v_constraint_name    TEXT;
  v_attempt            INTEGER := 0;
  v_max_attempts       CONSTANT INTEGER := 5;
BEGIN
  -- Idempotency short-circuit: preserve ON CONFLICT (id) semantics without hitting secondary indexes
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.id) THEN
    RETURN NEW;
  END IF;

  v_requested_username := NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'username'), '');
  v_email_prefix       := pg_catalog.split_part(COALESCE(NEW.email, ''), '@', 1);

  v_display_name := COALESCE(
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'displayName'), ''),
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'full_name'), ''),
    v_email_prefix
  );

  v_avatar_url := COALESCE(
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'avatar_url'), ''),
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'picture'), ''),
    NULL
  );

  -- Path A: Explicit user-selected username (e.g., Email OTP signup)
  -- Never silently mutate a user-chosen username; collision against uq_profiles_username_lower
  -- raises 23505 (unique_violation) and rolls back cleanly while preserving ON CONFLICT (id).
  IF v_requested_username IS NOT NULL THEN
    INSERT INTO public.profiles (id, email, username, display_name, avatar_url)
    VALUES (
      NEW.id,
      NEW.email,
      v_requested_username,
      v_display_name,
      v_avatar_url
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
  END IF;

  -- Path B: OAuth / metadata without explicit username
  -- Attempt 0 uses the clean email prefix if currently unclaimed; concurrent or existing
  -- collisions on uq_profiles_username_lower transition deterministically through bounded
  -- attempts 1..v_max_attempts (<= 30 chars). Unrelated unique violations re-raise untouched.
  v_base_username := COALESCE(NULLIF(pg_catalog.btrim(v_email_prefix), ''), 'user');

  IF EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE pg_catalog.lower(pg_catalog.btrim(p.username)) = pg_catalog.lower(pg_catalog.btrim(v_base_username))
  ) THEN
    v_attempt := 1;
  ELSE
    v_attempt := 0;
  END IF;

  LOOP
    IF v_attempt = 0 THEN
      v_candidate_username := v_base_username;
    ELSE
      v_suffix := CASE
        WHEN v_attempt = 1 THEN pg_catalog.substr(pg_catalog.replace(NEW.id::TEXT, '-', ''), 1, 6)
        ELSE pg_catalog.substr(pg_catalog.md5(NEW.id::TEXT || ':' || v_attempt::TEXT), 1, 6)
      END;
      v_candidate_username := pg_catalog.left(v_base_username, 23) || '_' || v_suffix;
    END IF;

    BEGIN
      INSERT INTO public.profiles (id, email, username, display_name, avatar_url)
      VALUES (
        NEW.id,
        NEW.email,
        v_candidate_username,
        v_display_name,
        v_avatar_url
      )
      ON CONFLICT (id) DO NOTHING;

      RETURN NEW;
    EXCEPTION
      WHEN unique_violation THEN
        IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.id) THEN
          RETURN NEW;
        END IF;

        GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
        IF v_constraint_name IS DISTINCT FROM 'uq_profiles_username_lower' THEN
          RAISE;
        END IF;

        IF v_attempt >= v_max_attempts THEN
          RAISE;
        END IF;

        v_attempt := v_attempt + 1;
    END;
  END LOOP;
END;
$$;

-- Restrict direct RPC execution while preserving PostgreSQL trigger invocation on auth.users
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM authenticated;
  END IF;
END
$$;

-- ------------------------------------------------------------------------------
-- 4. Preserve Trigger Name & AFTER INSERT Semantics on auth.users
-- ------------------------------------------------------------------------------
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

COMMIT;
