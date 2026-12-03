# 7Anime — Supabase Staging Migration Validation Guide

This package validates [auth-email-otp-profiles-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/auth-email-otp-profiles-migration.sql) in an **isolated Supabase staging project** before touching production (`7anime_one` / `rlim***tyod`).

> **IMPORTANT:** Do NOT execute any script in this folder against production. All schema validation must occur on a disposable staging Supabase project created manually.

---

## Step 0 — Create a Separate Supabase Staging Project (Manual)

Because this repository has no preconfigured staging Supabase project or `supabase/migrations` CI pipeline:

1. Sign in to the **Supabase Dashboard** and click **New project** under your organization (name it e.g. `7anime-staging`).
2. Save the staging project's URL and keys strictly in local/temporary staging settings — never overwrite production credentials or commit secrets.
3. Open **SQL Editor** inside `7anime-staging` (as the `postgres` role) and apply the base schema prerequisites first **if not yet initialized**, in this exact order:
   1. [supabase-schema.sql](file:///e:/7ANIME_NEW/backend/src/db/supabase-schema.sql) *(run **once** on a fresh DB only — its `CREATE POLICY` statements on `profiles`, `watchlist`, and `watch_history` are not wrapped in `DROP POLICY IF EXISTS`)*
   2. [add-cosmetics-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/add-cosmetics-migration.sql) *(must run after `supabase-schema.sql`; idempotent)*
   3. [episode-sync-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/episode-sync-migration.sql) *(must run before `push-notifications-migration.sql`; idempotent)*
   4. [push-notifications-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/push-notifications-migration.sql) *(depends on `episode_notifications` and `user_anime_alerts` from `episode-sync-migration.sql`; idempotent)*
4. (Optional) Seed synthetic staging users in **Authentication -> Users** (never import real production user emails/secrets).
5. **SQL Editor multi-query tip:** For [01-preflight-checks.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/01-preflight-checks.sql) and [03-post-migration-verification.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/03-post-migration-verification.sql), highlight and run one `SELECT` query at a time so Supabase SQL Editor displays every result grid instead of only the final query.

---

## Step 1 — Run Preflight Checks (Manual)

Execute [01-preflight-checks.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/01-preflight-checks.sql) in `7anime-staging` **SQL Editor**.

### Expected Results
- **Query 1 (`current_database()`):** Confirms you are in the staging Postgres database.
- **Query 2 (`EXISTS` prerequisites):** `has_auth_users = true`, `has_public_profiles = true`, `has_role_anon = true`, `has_role_authenticated = true`, `has_pgcrypto = true`, `has_uuid_ossp = true`, and `can_insert_auth_users = true` (needed for synthetic `auth.users` tests in Step 5).
- **Query 3 (Duplicate check):** **0 rows** returned.
- **Query 5 (`pg_constraint`):** Shows `profiles_pkey` and `profiles_username_key` prior to migration.
- **Query 7 (`handle_new_user`):** Shows the original trigger `on_auth_user_created` (`tgenabled = 'O'`) and original `handle_new_user()` definition.

---

## Step 2 — Execute Migration First Time (Manual)

Execute [02-apply-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/02-apply-migration.sql) in `7anime-staging` **SQL Editor**.

### Expected Result
- Entire `BEGIN; ... COMMIT;` transaction succeeds cleanly (`Success. No rows returned`).

---

## Step 3 — Run Post-Migration Verification (Manual)

Execute [03-post-migration-verification.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/03-post-migration-verification.sql) in `7anime-staging` **SQL Editor**.

### Expected Results
1. **Index (`uq_profiles_username_lower`):**
   - `is_unique = true`, `key_count = 1`, `is_valid = true`, `on_public_profiles = true`.
   - Record the exact `actual_indexprs` and `actual_indpred` values returned by PostgreSQL.
2. **Legacy constraint (`profiles_username_key`):**
   - `remaining_legacy_username_constraints = 0`.
3. **Trigger (`on_auth_user_created`):**
   - `enabled_flag = 'O'`, `AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()`.
4. **Function (`handle_new_user`):**
   - `is_security_definer = true`
   - `has_exact_empty_search_path = true`
   - `anon_execute = false`, `authenticated_execute = false`, `public_execute = false`.

---

## Step 4 — Verify Idempotency (Second Execution, Manual)

Re-execute [02-apply-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/02-apply-migration.sql) a **second time** in `7anime-staging`, then re-run [03-post-migration-verification.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/03-post-migration-verification.sql).

### Expected Result
- Second run passes the `pg_get_expr()` compatibility check and duplicate pre-check without errors (`COMMIT` succeeds).

---

## Step 5 — Execute Behavioral, Rollback & Failure Tests (Manual)

Follow [04-rollback-and-failure-tests.md](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/04-rollback-and-failure-tests.md) in `7anime-staging` **SQL Editor** to verify rollback atomicity, duplicate rejection (`StgJay_9f3a`/`stgjay_9f3a`/` stgjay_9f3a `), `NULL`/whitespace partial-index behavior, OAuth retries, existing profile preservation, and unrelated `unique_violation` re-raise.
