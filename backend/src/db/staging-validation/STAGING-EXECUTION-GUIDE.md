# 7Anime — Staging Environment Readiness & Execution Guide

> **Safety & Validation Notice:**  
> This guide prepares your team to run the first live validation of [auth-email-otp-profiles-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/auth-email-otp-profiles-migration.sql) in an **isolated Supabase staging project**.  
> **No SQL has been executed yet**, and preparing this guide does **not** mean the migration is validated or ready for production. Never connect to, modify, or execute anything from this package against production (`7anime_one` / `rlim***tyod`).

---

## A. Environment Identification (Staging vs. Production)

Before opening any SQL script or connecting the application, verify that you are targeting your **separate disposable staging Supabase project** and **never** production (`rlim***tyod`).

1. **Dashboard Project Check:**
   - Open the Supabase Dashboard and select your dedicated staging project (for example, `7anime-staging`).
   - Confirm the project name and project reference ID in the browser URL / project header do **not** match production (`rlim***tyod`).
2. **Credential Hygiene:**
   - Never copy production database passwords, service-role keys, or anon keys into staging scripts or commit `.env` files.
   - Store temporary staging URLs and keys only in local/staging environment configuration when running end-to-end app tests in Section G.
   - Do **not** paste or print secrets into SQL queries or evidence logs.
3. **SQL Editor Role & Context Check:**
   - Open **SQL Editor** in the staging project, ensure the active role is the default **`postgres`** owner role, and run Query 1 of [01-preflight-checks.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/01-preflight-checks.sql) to inspect `current_database()`, `current_user`, and `version()` before running anything else.

---

## B. Fresh Staging Database Setup (Prerequisites)

Skip this section **only** if your staging project already has the complete pre-OTP 7Anime database schema initialized.  
On a **brand-new empty Supabase staging project**, execute these four prerequisite SQL files in **SQL Editor**, strictly in this order:

1. **[supabase-schema.sql](file:///e:/7ANIME_NEW/backend/src/db/supabase-schema.sql)** *(Run **ONCE** on a fresh staging DB only)*
   - **Creates:** `uuid-ossp` and `pgcrypto` extensions, `public.profiles` (including legacy `username TEXT UNIQUE` constraint `profiles_username_key`), original `public.handle_new_user()`, `on_auth_user_created` trigger on `auth.users`, `public.watchlist`, `public.watch_history`, and `public.anime_likes`.
   - **Non-Idempotent Warning:** The `CREATE POLICY` statements for `public.profiles`, `public.watchlist`, and `public.watch_history` do **not** have `DROP POLICY IF EXISTS` guards. Running [supabase-schema.sql](file:///e:/7ANIME_NEW/backend/src/db/supabase-schema.sql) a second time will fail with duplicate-policy errors (`42710`). Run it **only once** on a fresh database.
2. **[add-cosmetics-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/add-cosmetics-migration.sql)** *(Must run **after** `supabase-schema.sql`; idempotent)*
   - Adds cosmetic columns (`avatar_decoration`, `banner_effect`, `banner_url`, `frame_style`, `username_glow`, `visibility`) and indexes to `public.profiles`. Uses `ALTER TABLE IF EXISTS public.profiles`, so running it before `supabase-schema.sql` silently skips all changes.
3. **[episode-sync-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/episode-sync-migration.sql)** *(Must run **before** `push-notifications-migration.sql`; idempotent)*
   - Creates `public.anime_sync_schedules`, `public.catalog_episodes`, `public.episode_notifications`, and `public.user_anime_alerts`.
4. **[push-notifications-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/push-notifications-migration.sql)** *(Must run **after** `episode-sync-migration.sql`; idempotent)*
   - Creates `public.push_subscriptions`, `public.notification_dispatch_snapshots`, `public.notification_deliveries`, and hardened Web Push RPCs/triggers that depend directly on `public.episode_notifications` and `public.user_anime_alerts`.

*(Optional before Step C: Seed synthetic non-production test accounts in **Authentication -> Users** if you want pre-existing rows for diagnostic testing—never import real user data or credentials.)*

---

## C. Preflight Checks (`01-preflight-checks.sql`)

All queries in [01-preflight-checks.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/01-preflight-checks.sql) are **strictly read-only `SELECT` statements**.

### How to Execute in Supabase SQL Editor
Because Supabase SQL Editor may only render the final statement's result grid when multiple `SELECT` statements are run at once, **highlight and run each query (1 through 7b) one at a time** and save every result.

### Expected Results
- **Query 1 — Context (`database_name`, `sql_role`, `postgresql_version`):**
  - Confirms you are in the staging database as `postgres` (or administrative owner) and records the exact PostgreSQL version.
- **Query 2 — Objects, Roles, Privileges & Extensions:**
  - `has_auth_users = true` and `has_public_profiles = true` (mandatory).
  - `has_role_anon = true` and `has_role_authenticated = true` (required for privilege revocation/verification checks).
  - `can_insert_auth_users = true` (required for the synthetic `auth.users` behavioral tests in `04-rollback-and-failure-tests.md`).
  - `has_pgcrypto` and `has_uuid_ossp`: used by prerequisite schemas (`supabase-schema.sql`, `episode-sync-migration.sql`, `push-notifications-migration.sql`). Note that [02-apply-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/02-apply-migration.sql) itself uses only built-in `pg_catalog.*` functions and does **not** directly depend on `pgcrypto` or `uuid-ossp`.
- **Query 3 — Duplicate Normalized Usernames (`LOWER(BTRIM(username))`):**
  - **Must return 0 rows.** If any duplicate groups appear, resolve them manually in staging before running the migration; otherwise [02-apply-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/02-apply-migration.sql) will intentionally abort.
- **Query 4 — `NULL` / Whitespace Summary:**
  - Informational counts (`total_profiles`, `null_usernames`, `whitespace_only_usernames`). Non-zero `NULL` or whitespace-only rows are valid because the new partial unique index ignores them.
- **Query 5 — Existing Constraints on `public.profiles`:**
  - Prior to migration, expect `profiles_pkey` (`PRIMARY KEY (id)`) and `profiles_username_key` (`UNIQUE (username)`).
- **Query 6 — Existing Indexes on `public.profiles`:**
  - Inspects `index_name`, `is_unique`, `key_count` (using `ind.indnkeyatts`), `index_definition`, `index_expression`, and `partial_predicate`. On a fresh pre-migration DB, `uq_profiles_username_lower` should not exist yet.
- **Query 7 (7a & 7b) — Existing Trigger & Function:**
  - `on_auth_user_created` exists on `auth.users` (`trigger_enabled_mode = 'O'`).
  - `public.handle_new_user` exists (`is_security_definer = true`; before migration `function_settings` is typically `null`).

---

## D. Migration Execution — First Run (`02-apply-migration.sql`)

Only proceed after **every** preflight check in Section C passes.

1. Open a new SQL Editor tab in your staging project and paste the **entire** contents of [02-apply-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/02-apply-migration.sql) (`BEGIN;` through `COMMIT;`).
2. Click **Run** once (never highlight a partial subset of statements).
3. **Expected result on success:** `Success. No rows returned` (entire transaction committed cleanly).

### What To Do If the Migration Transaction Fails
1. **Capture the full PostgreSQL error:** Save the exact error message, `SQLSTATE`, and detail/hint text.
2. **Confirm rollback:** Because [02-apply-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/02-apply-migration.sql) wraps all DDL in `BEGIN; ... COMMIT;`, any failure rolls back the entire migration automatically. If you need extra certainty, re-run Query 5/6/7 of [01-preflight-checks.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/01-preflight-checks.sql) to confirm prior state is intact.
3. **Do NOT manually run partial statements:** Never copy-paste individual `CREATE INDEX`, `DROP CONSTRAINT`, or `CREATE FUNCTION` lines out of the transaction block to "push it through."
4. **Diagnose before retrying:** Identify whether the failure came from normalized duplicates, an incompatible pre-existing `uq_profiles_username_lower` index, or missing role/owner permissions, resolve the root cause in staging, and re-run the complete [02-apply-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/02-apply-migration.sql) file from top to bottom.

---

## E. Post-Migration Verification & Idempotency Testing

### 1. First Verification (`03-post-migration-verification.sql`)
Run each of the 4 read-only `SELECT` queries in [03-post-migration-verification.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/03-post-migration-verification.sql) **one at a time** and verify:

| Query | Column / Check | Expected State |
| :--- | :--- | :--- |
| **Query 1** | `index_name`, `is_unique`, `key_count`, `is_valid`, `on_public_profiles` | `uq_profiles_username_lower`, `true`, `1` (`indnkeyatts`), `true`, `true` |
| **Query 1** | `actual_indexdef`, `actual_indexprs`, `actual_indpred` | Record verbatim; confirms `lower(btrim(username))` expression and `NULLIF(btrim(username), ''::text) IS NOT NULL` partial predicate |
| **Query 2** | `remaining_legacy_username_constraints` | `0` (`profiles_username_key` removed) |
| **Query 3** | `trigger_name`, `enabled_flag`, `trigger_definition` | `on_auth_user_created`, `'O'`, `AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()` |
| **Query 4** | `is_security_definer` | `true` |
| **Query 4** | `function_settings`, `has_exact_empty_search_path` | Contains `search_path=""`, and `has_exact_empty_search_path = true` |
| **Query 4** | `anon_execute`, `authenticated_execute`, `public_execute` | All three are `false` |

### 2. Second Migration Run (Idempotency Check) & Second Verification
1. Paste the **entire** [02-apply-migration.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/02-apply-migration.sql) into a clean SQL Editor tab and run it a **second time**.
   - **Purpose:** Exercises the `v_relkind IS NOT NULL` branch in the index compatibility guard against PostgreSQL's live `pg_get_expr()` output and verifies `CREATE UNIQUE INDEX IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS`, `CREATE OR REPLACE FUNCTION`, and trigger replacement succeed cleanly on repeat execution.
   - **Expected:** `Success. No rows returned`.
2. Re-run all 4 queries in [03-post-migration-verification.sql](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/03-post-migration-verification.sql) one by one and confirm all outputs match the first verification run identically.

---

## F. Behavioral & Rollback Tests (`04-rollback-and-failure-tests.md`)

Run Tests 2, 3, 4, 5a, and 5b from [04-rollback-and-failure-tests.md](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/04-rollback-and-failure-tests.md) in the staging SQL Editor. (Test 1 is the idempotency check already covered in Section E.2.)

### Execution Rules for Every Test Block
- Copy and run each **`DO $$ ... END $$;` block together with its immediately trailing `SELECT` statement in a single SQL Editor execution**.
  - Keeping them in the same run ensures `current_setting('staging.test*_result', TRUE)` runs in the same PostgreSQL session as `pg_catalog.set_config(..., FALSE)` (avoiding `NULL` status caused by pooled connections across separate clicks) and prints immediate post-rollback cleanup counts in the Results grid.
- Every test wraps all temporary DDL and synthetic `auth.users` / `public.profiles` rows inside a PL/pgSQL `BEGIN ... EXCEPTION` subtransaction that rolls back inside `DO $$` (even if an assertion fails).

### Summary of Tests 2–5b
- **Test 2 — Transaction Rollback Atomicity:** Creates `public._staging_tx_rollback_test` and `public.idx_staging_rollback_probe` inside a subtransaction, raises and catches `'Simulated failure after index/table DDL'`, and verifies `leftover_temp_table = null` and `leftover_temp_index = null`.
- **Test 3 — Explicit Username Uniqueness & Partial Index:** Inserts `StgJay_9f3a` (`stgjay1_9f3a@staging.invalid`), verifies `'stgjay_9f3a'` (**3b**) and `' stgjay_9f3a '` (**3c**) raise `23505` with `CONSTRAINT_NAME = 'uq_profiles_username_lower'`, verifies `NULL` / `'   '` / `''` updates succeed (**3d**), confirms `'StgJay_9f3a'` is never silently renamed, and verifies `0` leftover synthetic rows.
- **Test 4 — OAuth Retry, Suffix Collision, Idempotency & Unrelated `unique_violation` Re-Raise:** Verifies `stg_sakura_9f3a` (`...0201`), `stg_sakura_9f3a_222222` (`...0202`), attempt-2 md5 fallback (`abcdef12-...`), `handle_new_user()` profile preservation via temporary probe trigger `trg_staging_probe_idempotency` (**4d**), and immediate re-raise of unrelated `uq_staging_bio` violation without retry (**4e**), then verifies `0` leftover rows, `leftover_bio_index = null`, and `leftover_idempotency_trigger = false`.
- **Test 5a — Duplicate Pre-Check Abort:** Temporarily drops `uq_profiles_username_lower` inside a subtransaction, creates `'StgDup_9f3a'` and `'  stgdup_9f3a  '`, verifies duplicate detection catches `dup_groups = 1` / `stgdup_9f3a rows = 2`, and verifies `real_index_restored = true` and `0` leftover rows.
- **Test 5b — Incompatible Index Rejection:** Temporarily replaces `uq_profiles_username_lower` with `(pg_catalog.lower(username))` (missing `btrim`) inside a subtransaction, runs the exact guard from `02-apply-migration.sql`, catches the expected abort, and verifies PostgreSQL's subtransaction rollback restored the real `LOWER(BTRIM(username))` partial index intact even if assertions fail.
- **Final Read-Only Verification:** Execute the final `SELECT` at the bottom of [04-rollback-and-failure-tests.md](file:///e:/7ANIME_NEW/backend/src/db/staging-validation/04-rollback-and-failure-tests.md#L660-L685) to confirm `0` synthetic rows and zero probe objects remain.

---

## G. End-to-End Authentication Validation Checklist (Staging App + GoTrue)

SQL tests verify PostgreSQL constraints and `public.handle_new_user()` trigger behavior, **not** Supabase GoTrue Auth API responses, SMTP OTP delivery, Google OAuth redirects, or frontend error rendering.

Configure your staging backend/frontend temporarily against the **staging** Supabase project (ensure staging Auth has email confirmation/OTP enabled, SMTP configured, and a staging Google OAuth redirect configured) and verify every scenario below:

| # | Scenario | Layer Tested | Expected Behavior & What to Verify |
| :--- | :--- | :--- | :--- |
| **1** | **New email signup** | App + GoTrue + SMTP | Signup succeeds to pending-OTP state; staging inbox receives OTP email; user cannot access authenticated routes yet. |
| **2** | **Correct OTP verification** | App + GoTrue + DB Trigger | Entering valid OTP verifies email, issues session, fires `on_auth_user_created` -> `handle_new_user()`, and creates `public.profiles` row with exact selected `username`. |
| **3** | **Incorrect OTP rejection** | App + GoTrue | Entering wrong/expired OTP returns clear validation error; no valid session is granted. |
| **4** | **Duplicate username rejection** | App + GoTrue + DB Index (`uq_profiles_username_lower`) | Signing up with an existing username differing only in case or outer whitespace (e.g. `existinguser` vs `ExistingUser`) fails cleanly with a user-facing username availability error; no account/profile created and existing user's username is unchanged. |
| **5** | **Existing email + incorrect password** | App + GoTrue | Login fails with authentication error; no session token issued. |
| **6** | **Existing email + correct password** | App + GoTrue | Verified user logs in successfully and loads existing profile. |
| **7** | **Unverified user access rejection** | App + GoTrue | Attempting password login or protected access before completing OTP verification is rejected (no authenticated session allowed into app). |
| **8** | **Google OAuth login** | App + Google OAuth + GoTrue + DB Trigger | First-time Google OAuth creates `auth.users` + `public.profiles` (using email prefix, or bounded `prefix_<6hex>` suffix if prefix collides); repeat Google OAuth login signs in cleanly. |
| **9** | **Profile creation & preservation** | App + DB (`ON CONFLICT (id) DO NOTHING`) | Customizations to existing staging profile (`display_name`, `avatar_url`, cosmetics) remain intact across repeat logins and re-triggered auth flows; no existing staging users/profiles altered or deleted. |

---

## H. Evidence Collection Checklist (Save for Review)

Collect and store the following **non-secret** outputs (mask/omit any tokens, passwords, or real keys):

- [ ] **Environment proof:** Query 1 output from `01-preflight-checks.sql` (`database_name`, `sql_role`, `postgresql_version`) confirming staging context.
- [ ] **Preflight outputs:** Query 2 boolean flags, Query 3 (`0` rows), Query 4 counts, Query 5 pre-migration constraints (`profiles_pkey`, `profiles_username_key`), Query 6 pre-migration indexes (`key_count` via `indnkeyatts`), Query 7 trigger & function snapshot.
- [ ] **Migration Run 1 result:** Confirmation of clean `COMMIT` (`Success. No rows returned`), or full error message + `SQLSTATE` if aborted.
- [ ] **Post-migration verification (Run 1):** All 4 query outputs from `03-post-migration-verification.sql`, including **verbatim** `actual_indexdef`, `actual_indexprs`, `actual_indpred`, `proconfig` (`function_settings`), `has_exact_empty_search_path = true`, `remaining_legacy_username_constraints = 0`, and ACL flags (`false` for `anon`, `authenticated`, `PUBLIC`).
- [ ] **Migration Run 2 & Post-migration verification (Run 2):** Confirmation that second execution committed without errors and produced identical verification outputs.
- [ ] **Rollback & behavioral tests (Tests 2–5b + Final Check):** Captured `SELECT` grids and **Messages/Notices** logs (`PASS 2`, `PASS 3b/3c`, `PASS 4e`, `PASS 5a/5b`) plus Final Read-Only Verification output showing `0` leftover synthetic rows and `null`/`false` probe objects.
- [ ] **E2E authentication logs:** Browser network/console error payloads (redacted of tokens) and backend/Auth logs for Scenarios 1–9 above, specifically confirming how duplicate-username `23505` errors surface to the user during OTP signup.
