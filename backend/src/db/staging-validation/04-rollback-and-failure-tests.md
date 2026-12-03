# 7Anime — Staging Rollback & Behavioral Failure Tests

> **CRITICAL SAFETY WARNING:** Execute these SQL tests **ONLY** in your disposable Supabase **staging** project. Never execute synthetic `auth.users` / `public.profiles` test scripts in production (`rlim***tyod`).

Every test in this file uses a **self-contained PL/pgSQL `DO $$` block with an inner `BEGIN ... EXCEPTION` subtransaction** followed by a read-only verification `SELECT`:
- Because a PL/pgSQL `DO $$` block runs as one atomic database statement and rolls back its inner subtransaction **inside PL/pgSQL** (even if an assertion fails or Supabase SQL Editor executes separate batches across pooled connections), **none of these tests rely on an uncaught `RAISE EXCEPTION` followed by a separate `ROLLBACK;` statement**.
- All synthetic `auth.users` rows use collision-isolated `.staging.invalid` emails and `*_9f3a` usernames so existing staging users/profiles are untouched.

---

## Test 1 — Migration Idempotency (Second Execution)

Re-run [02-apply-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/02-apply-migration.sql) a second time in the **staging** SQL Editor, then re-run [03-post-migration-verification.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/03-post-migration-verification.sql) (one `SELECT` at a time).

- **Effect:** Schema no-op re-run + read-only verification.
- **Expected:** `COMMIT` succeeds cleanly with zero errors; index, function, and trigger remain identical and uncorrupted.

---

## Test 2 — Transaction Rollback Atomicity

- **Effect:** Temporarily creates a probe table (`public._staging_tx_rollback_test`) and probe index (`public.idx_staging_rollback_probe`) inside a PL/pgSQL subtransaction, deliberately raises `'Simulated failure after index/table DDL'`, catches it safely, and proves both DDL objects were rolled back. Works cleanly both before and after `02-apply-migration.sql`.

```sql
DO $$
DECLARE
  v_caught BOOLEAN := FALSE;
  v_err    TEXT;
BEGIN
  BEGIN
    CREATE TABLE public._staging_tx_rollback_test (id INTEGER PRIMARY KEY);
    CREATE INDEX idx_staging_rollback_probe
      ON public.profiles (pg_catalog.lower(pg_catalog.btrim(username)));
    RAISE EXCEPTION 'Simulated failure after index/table DDL';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM = 'Simulated failure after index/table DDL' THEN
        v_caught := TRUE;
        v_err := SQLERRM;
      ELSE
        RAISE;
      END IF;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST 2 FAILED: expected rollback exception was not caught.';
  END IF;

  IF to_regclass('public._staging_tx_rollback_test') IS NOT NULL
     OR to_regclass('public.idx_staging_rollback_probe') IS NOT NULL THEN
    RAISE EXCEPTION 'TEST 2 FAILED: temporary DDL persisted after subtransaction rollback!';
  END IF;

  PERFORM pg_catalog.set_config(
    'staging.test2_result',
    'PASS: caught "' || v_err || '" and rolled back probe table + index.',
    FALSE
  );
  RAISE NOTICE 'PASS 2: %', current_setting('staging.test2_result', TRUE);
END
$$;

SELECT
  current_setting('staging.test2_result', TRUE) AS test2_status,
  to_regclass('public._staging_tx_rollback_test') AS leftover_temp_table,
  to_regclass('public.idx_staging_rollback_probe') AS leftover_temp_index;
```

- **Expected:**
  - `test2_status`: `PASS: caught "Simulated failure after index/table DDL" and rolled back probe table + index.`
  - `leftover_temp_table`: `null`
  - `leftover_temp_index`: `null`

---

## Test 3 — Username Uniqueness, Whitespace Normalization & Explicit Collision Rejection

- **Effect:** Temporarily inserts synthetic `auth.users` / `public.profiles` rows inside a self-rolling-back subtransaction, verifies `uq_profiles_username_lower` rejects case-variant and whitespace-padded collisions with `23505`, verifies `NULL` / whitespace-only / empty updates succeed under the partial predicate, verifies `'StgJay_9f3a'` is never silently renamed, and rolls everything back before the final read-only `SELECT`.

```sql
DO $$
DECLARE
  v_constraint_name    TEXT;
  v_caught_3b          BOOLEAN := FALSE;
  v_caught_3c          BOOLEAN := FALSE;
  v_preserved_username TEXT;
  v_null_username      TEXT;
  v_empty_username     TEXT;
BEGIN
  BEGIN
    -- 3a. Create initial explicit signup user 'StgJay_9f3a'
    INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (
      '11111111-1111-4111-8111-000000000101',
      'authenticated',
      'authenticated',
      'stgjay1_9f3a@staging.invalid',
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"username": "StgJay_9f3a", "displayName": "StgJay_9f3a"}'::jsonb,
      pg_catalog.now(),
      pg_catalog.now()
    );

    -- 3b. Case-variant explicit collision 'stgjay_9f3a' MUST raise 23505 on uq_profiles_username_lower
    BEGIN
      INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      VALUES (
        '11111111-1111-4111-8111-000000000102',
        'authenticated',
        'authenticated',
        'stgjay2_9f3a@staging.invalid',
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{"username": "stgjay_9f3a"}'::jsonb,
        pg_catalog.now(),
        pg_catalog.now()
      );
      RAISE EXCEPTION 'TEST 3b FAILED: duplicate case-variant username was allowed!';
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
        IF v_constraint_name IS DISTINCT FROM 'uq_profiles_username_lower' THEN
          RAISE;
        END IF;
        v_caught_3b := TRUE;
        RAISE NOTICE 'PASS 3b: rejected case-variant explicit collision (%)', SQLERRM;
    END;

    -- 3c. Whitespace-padded explicit collision ' stgjay_9f3a ' MUST raise 23505 on uq_profiles_username_lower
    BEGIN
      INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      VALUES (
        '11111111-1111-4111-8111-000000000103',
        'authenticated',
        'authenticated',
        'stgjay3_9f3a@staging.invalid',
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{"username": " stgjay_9f3a "}'::jsonb,
        pg_catalog.now(),
        pg_catalog.now()
      );
      RAISE EXCEPTION 'TEST 3c FAILED: whitespace-padded collision was allowed!';
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
        IF v_constraint_name IS DISTINCT FROM 'uq_profiles_username_lower' THEN
          RAISE;
        END IF;
        v_caught_3c := TRUE;
        RAISE NOTICE 'PASS 3c: rejected whitespace-padded explicit collision (%)', SQLERRM;
    END;

    -- 3d. Verify NULL / whitespace-only / empty partial index allowance on profiles directly
    INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES
      ('11111111-1111-4111-8111-000000000104', 'authenticated', 'authenticated', 'nulluser1_9f3a@staging.invalid', '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()),
      ('11111111-1111-4111-8111-000000000105', 'authenticated', 'authenticated', 'nulluser2_9f3a@staging.invalid', '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now());

    UPDATE public.profiles SET username = NULL WHERE id = '11111111-1111-4111-8111-000000000104';
    UPDATE public.profiles SET username = '   ' WHERE id = '11111111-1111-4111-8111-000000000105';
    UPDATE public.profiles SET username = '' WHERE id = '11111111-1111-4111-8111-000000000104';
    -- Leave both 0104 ('') and 0105 ('   ') concurrently in blank/whitespace states, plus test NULL via reset
    UPDATE public.profiles SET username = NULL WHERE id = '11111111-1111-4111-8111-000000000104';

    SELECT username INTO v_preserved_username FROM public.profiles WHERE id = '11111111-1111-4111-8111-000000000101';
    SELECT username INTO v_null_username FROM public.profiles WHERE id = '11111111-1111-4111-8111-000000000104';
    SELECT username INTO v_empty_username FROM public.profiles WHERE id = '11111111-1111-4111-8111-000000000105';

    IF NOT v_caught_3b OR NOT v_caught_3c
       OR v_preserved_username IS DISTINCT FROM 'StgJay_9f3a'
       OR v_null_username IS NOT NULL
       OR v_empty_username IS DISTINCT FROM '   ' THEN
      RAISE EXCEPTION 'TEST 3 FAILED: unexpected username state (preserved=%, null=%, whitespace=%).',
        v_preserved_username, v_null_username, v_empty_username;
    END IF;

    PERFORM pg_catalog.set_config(
      'staging.test3_result',
      'PASS: rejected 3b/3c via uq_profiles_username_lower, allowed NULL/blank, preserved ' || v_preserved_username,
      FALSE
    );

    RAISE EXCEPTION '__STAGING_TEST3_ROLLBACK__';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> '__STAGING_TEST3_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'PASS 3: % (subtransaction rolled back)', current_setting('staging.test3_result', TRUE);
END
$$;

SELECT
  current_setting('staging.test3_result', TRUE) AS test3_status,
  (SELECT count(*) FROM auth.users WHERE id::text LIKE '11111111-1111-4111-8111-%') AS leftover_test3_auth_users,
  (SELECT count(*) FROM public.profiles WHERE id::text LIKE '11111111-1111-4111-8111-%') AS leftover_test3_profiles;
```

- **Expected:**
  - `test3_status`: `PASS: rejected 3b/3c via uq_profiles_username_lower, allowed NULL/blank, preserved StgJay_9f3a`
  - `leftover_test3_auth_users`: `0`
  - `leftover_test3_profiles`: `0`

---

## Test 4 — OAuth Username Retry, Suffix Collision, Idempotency & Unrelated `unique_violation` Re-Raise

- **Effect:** Temporarily inserts synthetic OAuth `auth.users` rows, creates a temporary `AFTER UPDATE` probe trigger to exercise `handle_new_user()` on an existing profile, and creates a temporary partial unique index `uq_staging_bio` inside a self-rolling-back subtransaction. Everything rolls back cleanly before the final read-only `SELECT`.

```sql
DO $$
DECLARE
  v_u1              TEXT;
  v_u2              TEXT;
  v_u4              TEXT;
  v_d1_after        TEXT;
  v_u1_after        TEXT;
  v_constraint_name TEXT;
  v_caught_4e       BOOLEAN := FALSE;
BEGIN
  BEGIN
    -- 4a. First OAuth user claims clean email prefix 'stg_sakura_9f3a' (15 chars)
    INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (
      '22222222-2222-4222-8222-000000000201',
      'authenticated',
      'authenticated',
      'stg_sakura_9f3a@a.staging.invalid',
      '{"provider":"google","providers":["google"]}'::jsonb,
      '{"full_name": "Sakura One", "picture": "https://img.example/1.png"}'::jsonb,
      pg_catalog.now(),
      pg_catalog.now()
    );

    -- 4b. Second OAuth user with colliding prefix 'STG_SAKURA_9F3A' gets attempt-1 suffix 'stg_sakura_9f3a_222222'
    INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (
      '22222222-2222-4222-8222-000000000202',
      'authenticated',
      'authenticated',
      'STG_SAKURA_9F3A@b.staging.invalid',
      '{"provider":"google","providers":["google"]}'::jsonb,
      '{"full_name": "Sakura Two"}'::jsonb,
      pg_catalog.now(),
      pg_catalog.now()
    );

    -- 4c. Pre-occupy attempt-1 suffix for UUID 'abcdef12-...' -> next OAuth user advances to attempt 2 (md5 suffix)
    INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (
      '22222222-2222-4222-8222-000000000203',
      'authenticated',
      'authenticated',
      'reserved_9f3a@c.staging.invalid',
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"username": "stg_sakura_9f3a_abcdef"}'::jsonb,
      pg_catalog.now(),
      pg_catalog.now()
    );

    INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (
      'abcdef12-2222-4222-8222-000000000204',
      'authenticated',
      'authenticated',
      'stg_sakura_9f3a@d.staging.invalid',
      '{"provider":"google","providers":["google"]}'::jsonb,
      '{"full_name": "Sakura Three"}'::jsonb,
      pg_catalog.now(),
      pg_catalog.now()
    );

    SELECT username INTO v_u1 FROM public.profiles WHERE id = '22222222-2222-4222-8222-000000000201';
    SELECT username INTO v_u2 FROM public.profiles WHERE id = '22222222-2222-4222-8222-000000000202';
    SELECT username INTO v_u4 FROM public.profiles WHERE id = 'abcdef12-2222-4222-8222-000000000204';

    IF v_u1 IS DISTINCT FROM 'stg_sakura_9f3a'
       OR v_u2 IS DISTINCT FROM 'stg_sakura_9f3a_222222'
       OR v_u4 IS NULL
       OR v_u4 NOT LIKE 'stg_sakura_9f3a_%'
       OR v_u4 = 'stg_sakura_9f3a_abcdef'
       OR char_length(v_u4) > 30 THEN
      RAISE EXCEPTION 'TEST 4a-4c FAILED: u1=%, u2=%, u4=%', v_u1, v_u2, v_u4;
    END IF;

    -- 4d. Existing profile idempotency: customize row, re-fire handle_new_user() for same NEW.id, confirm untouched
    UPDATE public.profiles
    SET display_name = 'Custom Preserved Name'
    WHERE id = '22222222-2222-4222-8222-000000000201';

    CREATE TRIGGER trg_staging_probe_idempotency
      AFTER UPDATE ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

    UPDATE auth.users
    SET raw_user_meta_data = '{"username": "should_not_overwrite_9f3a", "displayName": "Overwritten Name"}'::jsonb
    WHERE id = '22222222-2222-4222-8222-000000000201';

    DROP TRIGGER trg_staging_probe_idempotency ON auth.users;

    SELECT username, display_name
    INTO v_u1_after, v_d1_after
    FROM public.profiles
    WHERE id = '22222222-2222-4222-8222-000000000201';

    IF v_u1_after IS DISTINCT FROM 'stg_sakura_9f3a'
       OR v_d1_after IS DISTINCT FROM 'Custom Preserved Name' THEN
      RAISE EXCEPTION 'TEST 4d FAILED: existing profile mutated (username=%, display_name=%).',
        v_u1_after, v_d1_after;
    END IF;

    -- 4e. Unrelated unique violation (partial bio index) MUST re-raise immediately with CONSTRAINT_NAME = uq_staging_bio
    CREATE UNIQUE INDEX uq_staging_bio
      ON public.profiles (bio)
      WHERE bio = '__staging_bio_probe_9f3a__';
    UPDATE public.profiles SET bio = '__staging_bio_probe_9f3a__' WHERE id = '22222222-2222-4222-8222-000000000201';
    ALTER TABLE public.profiles ALTER COLUMN bio SET DEFAULT '__staging_bio_probe_9f3a__';

    BEGIN
      INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      VALUES (
        '22222222-2222-4222-8222-000000000205',
        'authenticated',
        'authenticated',
        'stg_unrelated_9f3a@e.staging.invalid',
        '{"provider":"google","providers":["google"]}'::jsonb,
        '{}'::jsonb,
        pg_catalog.now(),
        pg_catalog.now()
      );
      RAISE EXCEPTION 'TEST 4e FAILED: unrelated unique violation was swallowed!';
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
        IF v_constraint_name IS DISTINCT FROM 'uq_staging_bio' THEN
          RAISE EXCEPTION 'TEST 4e FAILED: expected uq_staging_bio, got % (%).', v_constraint_name, SQLERRM;
        END IF;
        v_caught_4e := TRUE;
        RAISE NOTICE 'PASS 4e: unrelated unique_violation (%) re-raised cleanly (%)', v_constraint_name, SQLERRM;
    END;

    IF NOT v_caught_4e THEN
      RAISE EXCEPTION 'TEST 4e FAILED: expected exception was not caught.';
    END IF;

    PERFORM pg_catalog.set_config(
      'staging.test4_result',
      'PASS: u1=' || v_u1 || ', u2=' || v_u2 || ', u4=' || v_u4 || ', idempotent_display=' || v_d1_after || ', re-raised=uq_staging_bio',
      FALSE
    );

    RAISE EXCEPTION '__STAGING_TEST4_ROLLBACK__';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> '__STAGING_TEST4_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'PASS 4: % (subtransaction rolled back)', current_setting('staging.test4_result', TRUE);
END
$$;

SELECT
  current_setting('staging.test4_result', TRUE) AS test4_status,
  (SELECT count(*) FROM auth.users
   WHERE id::text LIKE '22222222-2222-4222-8222-%'
      OR id = 'abcdef12-2222-4222-8222-000000000204'::uuid) AS leftover_test4_auth_users,
  (SELECT count(*) FROM public.profiles
   WHERE id::text LIKE '22222222-2222-4222-8222-%'
      OR id = 'abcdef12-2222-4222-8222-000000000204'::uuid) AS leftover_test4_profiles,
  to_regclass('public.uq_staging_bio') AS leftover_bio_index,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgname = 'trg_staging_probe_idempotency'
  ) AS leftover_idempotency_trigger;
```

- **Expected:**
  - `test4_status`: `PASS: u1=stg_sakura_9f3a, u2=stg_sakura_9f3a_222222, u4=stg_sakura_9f3a_<6hex>, idempotent_display=Custom Preserved Name, re-raised=uq_staging_bio` (where `<6hex>` is `<> abcdef`)
  - `leftover_test4_auth_users`: `0`
  - `leftover_test4_profiles`: `0`
  - `leftover_bio_index`: `null`
  - `leftover_idempotency_trigger`: `false`

---

## Test 5 — Duplicate Pre-Check Abort & Incompatible Index Rejection

### 5a. Duplicate Pre-Check Abort
- **Effect:** Temporarily drops `uq_profiles_username_lower` inside a self-rolling-back subtransaction (note: takes a brief `ACCESS EXCLUSIVE` lock on staging `public.profiles` until the subtransaction ends), inserts two whitespace/case-colliding profiles (`'StgDup_9f3a'` and `'  stgdup_9f3a  '`), runs the migration's duplicate detection logic, and rolls everything back cleanly.

```sql
DO $$
DECLARE
  v_dup_groups  INTEGER;
  v_stgdup_rows INTEGER;
BEGIN
  BEGIN
    DROP INDEX IF EXISTS public.uq_profiles_username_lower;
    ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_username_key;

    INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES
      ('33333333-3333-4333-8333-000000000301', 'authenticated', 'authenticated', 'dup1_9f3a@staging.invalid', '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now()),
      ('33333333-3333-4333-8333-000000000302', 'authenticated', 'authenticated', 'dup2_9f3a@staging.invalid', '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, pg_catalog.now(), pg_catalog.now());

    UPDATE public.profiles SET username = 'StgDup_9f3a' WHERE id = '33333333-3333-4333-8333-000000000301';
    UPDATE public.profiles SET username = '  stgdup_9f3a  ' WHERE id = '33333333-3333-4333-8333-000000000302';

    SELECT pg_catalog.count(*)
    INTO v_dup_groups
    FROM (
      SELECT 1
      FROM public.profiles
      WHERE NULLIF(pg_catalog.btrim(username), '') IS NOT NULL
      GROUP BY pg_catalog.lower(pg_catalog.btrim(username))
      HAVING pg_catalog.count(*) > 1
    ) AS duplicates;

    SELECT pg_catalog.count(*)
    INTO v_stgdup_rows
    FROM public.profiles
    WHERE pg_catalog.lower(pg_catalog.btrim(username)) = 'stgdup_9f3a';

    IF v_dup_groups < 1 OR v_stgdup_rows <> 2 THEN
      RAISE EXCEPTION 'TEST 5a FAILED: expected duplicate detection (dup_groups=%, stgdup_rows=%).',
        v_dup_groups, v_stgdup_rows;
    END IF;

    PERFORM pg_catalog.set_config(
      'staging.test5a_result',
      'PASS: detected dup_groups=' || v_dup_groups || ', normalized stgdup_9f3a rows=' || v_stgdup_rows,
      FALSE
    );

    RAISE EXCEPTION '__STAGING_TEST5A_ROLLBACK__';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> '__STAGING_TEST5A_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  IF to_regclass('public.uq_profiles_username_lower') IS NULL THEN
    RAISE EXCEPTION 'TEST 5a FAILED: uq_profiles_username_lower missing after rollback!';
  END IF;

  RAISE NOTICE 'PASS 5a: % (subtransaction rolled back)', current_setting('staging.test5a_result', TRUE);
END
$$;

SELECT
  current_setting('staging.test5a_result', TRUE) AS test5a_status,
  (SELECT count(*) FROM auth.users WHERE id::text LIKE '33333333-3333-4333-8333-%') AS leftover_test5a_auth_users,
  (SELECT count(*) FROM public.profiles WHERE id::text LIKE '33333333-3333-4333-8333-%') AS leftover_test5a_profiles,
  to_regclass('public.uq_profiles_username_lower') IS NOT NULL AS real_index_restored;
```

- **Expected:**
  - `test5a_status`: `PASS: detected dup_groups=1, normalized stgdup_9f3a rows=2`
  - `leftover_test5a_auth_users`: `0`
  - `leftover_test5a_profiles`: `0`
  - `real_index_restored`: `true`

### 5b. Incompatible Index Rejection (Guaranteed Rollback Even on Assertion Failure)
- **Prerequisite:** Run after `02-apply-migration.sql` so `public.uq_profiles_username_lower` is already present.
- **Effect:** Temporarily drops `public.uq_profiles_username_lower` and creates an incompatible index `(pg_catalog.lower(username))` (missing `btrim`) inside an inner `BEGIN ... EXCEPTION` subtransaction, runs the **exact** compatibility guard logic from `02-apply-migration.sql`, verifies the incompatible-index abort is raised and caught, and **automatically rolls back the inner subtransaction even if any assertion fails**—so the incompatible index can **never** be left behind.

```sql
DO $$
DECLARE
  v_relkind     "char";
  v_is_unique   BOOLEAN;
  v_indnatts    SMALLINT;
  v_on_profiles BOOLEAN;
  v_index_def   TEXT;
  v_raw_expr    TEXT;
  v_raw_pred    TEXT;
  v_norm_expr   TEXT;
  v_norm_pred   TEXT;
  v_caught_5b   BOOLEAN := FALSE;
  v_err         TEXT;
BEGIN
  BEGIN
    DROP INDEX IF EXISTS public.uq_profiles_username_lower;
    CREATE UNIQUE INDEX uq_profiles_username_lower
      ON public.profiles (pg_catalog.lower(username))
      WHERE NULLIF(pg_catalog.btrim(username), '') IS NOT NULL;

    -- Exact index compatibility guard logic from 02-apply-migration.sql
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

    RAISE EXCEPTION 'TEST 5b FAILED: incompatible index guard did NOT abort!';
  EXCEPTION
    WHEN OTHERS THEN
      -- PostgreSQL automatically rolled back DROP INDEX and the incompatible CREATE UNIQUE INDEX
      -- before entering this EXCEPTION block.
      IF SQLSTATE = 'P0001'
         AND SQLERRM LIKE 'Migration aborted: existing index public.uq_profiles_username_lower has an incompatible definition%' THEN
        v_caught_5b := TRUE;
        v_err := SQLERRM;
      ELSE
        RAISE;
      END IF;
  END;

  IF NOT v_caught_5b THEN
    RAISE EXCEPTION 'TEST 5b FAILED: expected abort was not caught.';
  END IF;

  -- Verify real uq_profiles_username_lower was restored intact by subtransaction rollback
  SELECT
    i.indisunique,
    i.indnatts,
    pg_catalog.pg_get_indexdef(c.oid),
    pg_catalog.pg_get_expr(i.indexprs, i.indrelid),
    pg_catalog.pg_get_expr(i.indpred, i.indrelid)
  INTO
    v_is_unique,
    v_indnatts,
    v_index_def,
    v_raw_expr,
    v_raw_pred
  FROM pg_catalog.pg_class c
  INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  INNER JOIN pg_catalog.pg_index i ON i.indexrelid = c.oid
  WHERE n.nspname = 'public'
    AND c.relname = 'uq_profiles_username_lower'
    AND c.relkind = 'i';

  v_norm_expr := pg_catalog.regexp_replace(
    pg_catalog.replace(pg_catalog.replace(pg_catalog.lower(COALESCE(v_raw_expr, '')), 'pg_catalog.', ''), '::text', ''),
    '\s+', '', 'g'
  );
  v_norm_pred := pg_catalog.regexp_replace(
    pg_catalog.replace(pg_catalog.replace(pg_catalog.lower(COALESCE(v_raw_pred, '')), 'pg_catalog.', ''), '::text', ''),
    '\s+', '', 'g'
  );

  IF COALESCE(v_is_unique, FALSE) IS NOT TRUE
     OR COALESCE(v_indnatts, 0) <> 1
     OR v_norm_expr NOT IN ('lower(btrim(username))', '(lower(btrim(username)))')
     OR v_norm_pred NOT IN (
       'nullif(btrim(username),'''')isnotnull',
       '(nullif(btrim(username),'''')isnotnull)',
       '(nullif(btrim(username),''''))isnotnull',
       '((nullif(btrim(username),''''))isnotnull)'
     ) THEN
    RAISE EXCEPTION 'TEST 5b FAILED: uq_profiles_username_lower after rollback is invalid (%).',
      COALESCE(v_index_def, '<missing>');
  END IF;

  PERFORM pg_catalog.set_config(
    'staging.test5b_result',
    'PASS: incompatible index rejected and rolled back cleanly.',
    FALSE
  );
  RAISE NOTICE 'PASS 5b: % (caught: %)', current_setting('staging.test5b_result', TRUE), v_err;
END
$$;

SELECT
  current_setting('staging.test5b_result', TRUE) AS test5b_status,
  pg_catalog.pg_get_indexdef(c.oid) AS active_uq_profiles_username_lower_def
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'uq_profiles_username_lower'
  AND c.relkind = 'i';
```

- **Expected:**
  - `test5b_status`: `PASS: incompatible index rejected and rolled back cleanly.`
  - `active_uq_profiles_username_lower_def`: shows the original `UNIQUE INDEX uq_profiles_username_lower ON public.profiles USING btree (lower(btrim(username))) WHERE (NULLIF(btrim(username), ''::text) IS NOT NULL)` definition.

---

## Final Read-Only Verification — Confirm Zero Synthetic Data or Objects Remain

Run this read-only `SELECT` after completing Tests 1–5b:

```sql
SELECT
  (SELECT count(*) FROM auth.users
   WHERE id::text LIKE '11111111-1111-4111-8111-%'
      OR id::text LIKE '22222222-2222-4222-8222-%'
      OR id::text LIKE '33333333-3333-4333-8333-%'
      OR id = 'abcdef12-2222-4222-8222-000000000204'::uuid) AS leftover_test_auth_users,
  (SELECT count(*) FROM public.profiles
   WHERE id::text LIKE '11111111-1111-4111-8111-%'
      OR id::text LIKE '22222222-2222-4222-8222-%'
      OR id::text LIKE '33333333-3333-4333-8333-%'
      OR id = 'abcdef12-2222-4222-8222-000000000204'::uuid) AS leftover_test_profiles,
  to_regclass('public._staging_tx_rollback_test') AS leftover_temp_table,
  to_regclass('public.idx_staging_rollback_probe') AS leftover_temp_index,
  to_regclass('public.uq_staging_bio') AS leftover_bio_index,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgname = 'trg_staging_probe_idempotency'
  ) AS leftover_idempotency_trigger,
  pg_catalog.pg_get_indexdef(c.oid) AS active_uq_profiles_username_lower_def
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'uq_profiles_username_lower'
  AND c.relkind = 'i';
```

- **Expected:** `leftover_test_auth_users = 0`, `leftover_test_profiles = 0`, `leftover_temp_table = null`, `leftover_temp_index = null`, `leftover_bio_index = null`, `leftover_idempotency_trigger = false`, and `active_uq_profiles_username_lower_def` shows the real `LOWER(BTRIM(username))` partial unique index.
