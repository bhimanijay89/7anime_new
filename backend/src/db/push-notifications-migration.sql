-- ==============================================================================
-- 7Anime — Web Push Notifications Migration (Phase 1 Final Reliability Hardening)
-- Additive migration on top of supabase-schema.sql & episode-sync-migration.sql.
-- Execute in Supabase Dashboard -> SQL Editor. Safe to run repeatedly (idempotent).
-- Does NOT alter existing table structures, episode_notifications constraints,
-- or user_anime_alerts semantics.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. User-bound Browser Web Push Subscriptions
-- All mutations & full-secret reads are performed strictly by the authenticated backend
-- via service_role. Authenticated clients never write directly to this table.
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web',
  user_agent TEXT,
  device_label TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  enabled_updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_push_subscriptions_endpoint UNIQUE (endpoint)
);

ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS enabled_updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now();

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_enabled
  ON public.push_subscriptions (user_id, enabled);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_updated_at
  ON public.push_subscriptions (updated_at DESC);

-- Guarantee push_subscriptions.enabled_updated_at updates ONLY when `enabled` actually transitions
-- (e.g. initial creation, FALSE -> TRUE reactivation, or TRUE -> FALSE auto-disablement on 404/410),
-- and NEVER shifts on unrelated updates like last_success_at or fail_count resets.
CREATE OR REPLACE FUNCTION public.trg_track_push_subscription_enabled_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.enabled_updated_at := pg_catalog.now();
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.enabled IS DISTINCT FROM OLD.enabled THEN
      NEW.enabled_updated_at := pg_catalog.now();
    ELSE
      NEW.enabled_updated_at := OLD.enabled_updated_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_push_subscriptions_enabled_updated_at ON public.push_subscriptions;
CREATE TRIGGER trg_push_subscriptions_enabled_updated_at
  BEFORE INSERT OR UPDATE ON public.push_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_track_push_subscription_enabled_change();

-- 2. Event-Time Dispatch Snapshot Ledger (Prevents retroactive delivery after event time)
CREATE TABLE IF NOT EXISTS public.notification_dispatch_snapshots (
  notification_id UUID NOT NULL REFERENCES public.episode_notifications(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('web_push')),
  enqueued_count INTEGER NOT NULL DEFAULT 0 CHECK (enqueued_count >= 0),
  snapshotted_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT pk_notification_dispatch_snapshots PRIMARY KEY (notification_id, channel)
);

-- 3. Durable Per-Device Delivery Queue & Audit Ledger (with lease fencing token)
CREATE TABLE IF NOT EXISTS public.notification_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id UUID NOT NULL REFERENCES public.episode_notifications(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('web_push')),
  target_id UUID REFERENCES public.push_subscriptions(id) ON DELETE SET NULL,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'sent', 'failed', 'skipped_gone')
  ),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  claim_count INTEGER NOT NULL DEFAULT 0 CHECK (claim_count >= 0),
  provider_status INTEGER,
  sent_at TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  locked_until TIMESTAMPTZ,
  locked_by TEXT,
  lock_token UUID,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_notification_deliveries_dedupe UNIQUE (dedupe_key)
);

ALTER TABLE public.notification_deliveries
  ADD COLUMN IF NOT EXISTS claim_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.notification_deliveries
  ADD COLUMN IF NOT EXISTS lock_token UUID;

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_claim
  ON public.notification_deliveries (channel, next_attempt_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_notif_id
  ON public.notification_deliveries (notification_id);

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_user_created
  ON public.notification_deliveries (user_id, created_at DESC);

-- 4. Least-Privilege Row Level Security & Grants
-- All writes & privileged push delivery processing use backend service_role only.
-- Direct client access via Supabase SDK has ZERO write permissions and ZERO secret-key visibility.
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_dispatch_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.push_subscriptions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.notification_deliveries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.notification_dispatch_snapshots FROM PUBLIC, anon, authenticated;

-- Allow authenticated read of non-sensitive device metadata & delivery status under strict RLS
GRANT SELECT (id, user_id, platform, device_label, enabled, fail_count, last_success_at, created_at, updated_at)
  ON TABLE public.push_subscriptions TO authenticated;
GRANT SELECT (id, notification_id, user_id, channel, target_id, status, attempts, sent_at, created_at, updated_at)
  ON TABLE public.notification_deliveries TO authenticated;

GRANT ALL ON TABLE public.push_subscriptions TO service_role;
GRANT ALL ON TABLE public.notification_deliveries TO service_role;
GRANT ALL ON TABLE public.notification_dispatch_snapshots TO service_role;

DROP POLICY IF EXISTS "Users can view their own push subscriptions." ON public.push_subscriptions;
DROP POLICY IF EXISTS "Users can insert their own push subscriptions." ON public.push_subscriptions;
DROP POLICY IF EXISTS "Users can update their own push subscriptions." ON public.push_subscriptions;
DROP POLICY IF EXISTS "Users can delete their own push subscriptions." ON public.push_subscriptions;

CREATE POLICY "Users can view their own push subscriptions."
  ON public.push_subscriptions FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can view their own notification deliveries." ON public.notification_deliveries;
CREATE POLICY "Users can view their own notification deliveries."
  ON public.notification_deliveries FOR SELECT
  USING (auth.uid() = user_id);

-- 5. Backfill Snapshot Ledger for Pre-Migration Notifications
-- Ensures installing/re-running this migration never sends historical pre-migration episodes.
INSERT INTO public.notification_dispatch_snapshots (notification_id, channel, enqueued_count, snapshotted_at)
SELECT en.id, 'web_push', 0, pg_catalog.now()
FROM public.episode_notifications en
ON CONFLICT (notification_id, channel) DO NOTHING;

-- 6. Hardened SECURITY DEFINER RPCs (SET search_path = '', fully qualified names)

-- Atomically snapshots event-time eligible subscribers for one canonical episode notification.
-- Once the snapshot row exists in notification_dispatch_snapshots, repeated invocations return 0
-- and future alert/subscription enablements cannot trigger retroactive deliveries.
CREATE OR REPLACE FUNCTION public.enqueue_web_push_deliveries(p_notification_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claimed INTEGER := 0;
  v_inserted INTEGER := 0;
BEGIN
  INSERT INTO public.notification_dispatch_snapshots (
    notification_id,
    channel,
    enqueued_count,
    snapshotted_at
  )
  SELECT
    en.id,
    'web_push',
    0,
    pg_catalog.now()
  FROM public.episode_notifications en
  WHERE en.id = p_notification_id
  ON CONFLICT (notification_id, channel) DO NOTHING;

  GET DIAGNOSTICS v_claimed = ROW_COUNT;
  IF v_claimed = 0 THEN
    RETURN 0;
  END IF;

  INSERT INTO public.notification_deliveries (
    notification_id,
    user_id,
    channel,
    target_id,
    dedupe_key,
    status,
    attempts,
    claim_count,
    next_attempt_at
  )
  SELECT
    en.id,
    uaa.user_id,
    'web_push',
    ps.id,
    en.id::text || ':web_push:' || ps.id::text,
    'pending',
    0,
    0,
    pg_catalog.now()
  FROM public.episode_notifications en
  INNER JOIN public.user_anime_alerts uaa
    ON uaa.anilist_id = en.anilist_id
   AND uaa.enabled = TRUE
  INNER JOIN public.push_subscriptions ps
    ON ps.user_id = uaa.user_id
   AND ps.enabled = TRUE
  WHERE en.id = p_notification_id
  ON CONFLICT (dedupe_key) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  UPDATE public.notification_dispatch_snapshots
  SET enqueued_count = v_inserted
  WHERE notification_id = p_notification_id
    AND channel = 'web_push';

  RETURN v_inserted;
END;
$$;

-- Trigger function: atomically materializes event-time push deliveries on episode insert,
-- while STRICTLY isolating failures via a PL/pgSQL subtransaction block (BEGIN ... EXCEPTION).
-- Any enqueue error automatically rolls back partial snapshot/delivery writes and logs a safe
-- warning without ever aborting the canonical episode_notifications insert.
CREATE OR REPLACE FUNCTION public.trg_enqueue_web_push_on_episode_notification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  BEGIN
    PERFORM public.enqueue_web_push_deliveries(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[push_notifications] Non-fatal enqueue failure for notification_id=% (sqlstate=%): %',
      NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_episode_notifications_enqueue_web_push ON public.episode_notifications;
CREATE TRIGGER trg_episode_notifications_enqueue_web_push
  AFTER INSERT ON public.episode_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_enqueue_web_push_on_episode_notification();

-- Reconciliation fallback ONLY for un-snapshotted recent notifications (e.g. if the AFTER INSERT
-- trigger failed & rolled back its subtransaction).
-- Design & known limitation:
--   - Records notification_dispatch_snapshots even when 0 rows qualify so known-ineligible or
--     conservatively skipped notifications are never repeatedly re-evaluated.
--   - Uses mutable user_anime_alerts.updated_at and push_subscriptions.enabled_updated_at <= en.created_at
--     to prevent retroactive deliveries when alerts/subscriptions are enabled after the episode event.
--   - Because mutable timestamps cannot reconstruct full multi-toggle history if a trigger failed AND a user
--     subsequently toggled a state before recovery ran, recovery errs conservatively (no retroactive guess).
CREATE OR REPLACE FUNCTION public.reconcile_recent_web_push_deliveries(p_lookback_hours INTEGER DEFAULT 24)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_total_inserted INTEGER := 0;
  v_hours INTEGER := LEAST(GREATEST(COALESCE(p_lookback_hours, 24), 1), 168);
  v_notif RECORD;
  v_claimed INTEGER := 0;
  v_inserted INTEGER := 0;
BEGIN
  FOR v_notif IN
    SELECT en.id, en.created_at
    FROM public.episode_notifications en
    WHERE en.created_at >= pg_catalog.now() - pg_catalog.make_interval(hours => v_hours)
      AND NOT EXISTS (
        SELECT 1
        FROM public.notification_dispatch_snapshots nds
        WHERE nds.notification_id = en.id
          AND nds.channel = 'web_push'
      )
    ORDER BY en.created_at ASC
  LOOP
    INSERT INTO public.notification_dispatch_snapshots (
      notification_id,
      channel,
      enqueued_count,
      snapshotted_at
    )
    VALUES (v_notif.id, 'web_push', 0, pg_catalog.now())
    ON CONFLICT (notification_id, channel) DO NOTHING;

    GET DIAGNOSTICS v_claimed = ROW_COUNT;
    IF v_claimed = 0 THEN
      CONTINUE;
    END IF;

    INSERT INTO public.notification_deliveries (
      notification_id,
      user_id,
      channel,
      target_id,
      dedupe_key,
      status,
      attempts,
      claim_count,
      next_attempt_at
    )
    SELECT
      en.id,
      uaa.user_id,
      'web_push',
      ps.id,
      en.id::text || ':web_push:' || ps.id::text,
      'pending',
      0,
      0,
      pg_catalog.now()
    FROM public.episode_notifications en
    INNER JOIN public.user_anime_alerts uaa
      ON uaa.anilist_id = en.anilist_id
     AND uaa.enabled = TRUE
     AND uaa.updated_at <= en.created_at
    INNER JOIN public.push_subscriptions ps
      ON ps.user_id = uaa.user_id
     AND ps.enabled = TRUE
     AND ps.enabled_updated_at <= en.created_at
    WHERE en.id = v_notif.id
    ON CONFLICT (dedupe_key) DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    UPDATE public.notification_dispatch_snapshots
    SET enqueued_count = v_inserted
    WHERE notification_id = v_notif.id
      AND channel = 'web_push';

    v_total_inserted := v_total_inserted + v_inserted;
  END LOOP;

  RETURN v_total_inserted;
END;
$$;

-- Drop prior signature cleanly when expanding return columns so repeated execution is always safe.
DROP FUNCTION IF EXISTS public.claim_due_web_push_deliveries(TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.claim_due_web_push_deliveries(TEXT, INTEGER, INTEGER, INTEGER);

-- Atomically claims due deliveries with a unique fencing lock_token without consuming attempts
-- prior to actual provider invocation. Also retires repeated crash-loop rows beyond p_max_claims.
CREATE OR REPLACE FUNCTION public.claim_due_web_push_deliveries(
  p_worker_id TEXT,
  p_batch_limit INTEGER DEFAULT 25,
  p_lease_seconds INTEGER DEFAULT 60,
  p_max_claims INTEGER DEFAULT 20
)
RETURNS TABLE (
  delivery_id UUID,
  notification_id UUID,
  user_id UUID,
  target_id UUID,
  dedupe_key TEXT,
  attempts INTEGER,
  claim_count INTEGER,
  lock_token UUID,
  locked_until TIMESTAMPTZ,
  endpoint TEXT,
  p256dh TEXT,
  auth TEXT,
  subscription_enabled BOOLEAN,
  anilist_id INTEGER,
  season_number INTEGER,
  episode_number INTEGER,
  anime_title TEXT,
  route_id TEXT,
  episode_title TEXT,
  poster_url TEXT,
  thumbnail_url TEXT,
  airing_at BIGINT,
  available_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_lease_until TIMESTAMPTZ := pg_catalog.now() + pg_catalog.make_interval(secs => GREATEST(COALESCE(p_lease_seconds, 60), 15));
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_batch_limit, 25), 1), 100);
  v_max_claims INTEGER := LEAST(GREATEST(COALESCE(p_max_claims, 20), 1), 100);
BEGIN
  -- Quarantine stale poison rows that exhausted the crash-claim ceiling without completing
  UPDATE public.notification_deliveries nd
  SET
    status = 'failed',
    locked_by = NULL,
    lock_token = NULL,
    locked_until = NULL,
    error_message = COALESCE(nd.error_message, 'Exceeded maximum worker claim ceiling without completion.'),
    updated_at = v_now
  WHERE nd.channel = 'web_push'
    AND nd.status = 'pending'
    AND nd.claim_count >= v_max_claims
    AND (nd.locked_until IS NULL OR nd.locked_until < v_now);

  RETURN QUERY
  WITH due AS (
    SELECT nd.id
    FROM public.notification_deliveries nd
    WHERE nd.channel = 'web_push'
      AND nd.status = 'pending'
      AND nd.next_attempt_at <= v_now
      AND nd.claim_count < v_max_claims
      AND (nd.locked_until IS NULL OR nd.locked_until < v_now)
    ORDER BY nd.next_attempt_at ASC, nd.created_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE public.notification_deliveries nd
    SET
      locked_by = p_worker_id,
      lock_token = pg_catalog.gen_random_uuid(),
      locked_until = v_lease_until,
      claim_count = nd.claim_count + 1,
      updated_at = v_now
    FROM due
    WHERE nd.id = due.id
    RETURNING
      nd.id,
      nd.notification_id,
      nd.user_id,
      nd.target_id,
      nd.dedupe_key,
      nd.attempts,
      nd.claim_count,
      nd.lock_token,
      nd.locked_until
  )
  SELECT
    c.id AS delivery_id,
    c.notification_id,
    c.user_id,
    c.target_id,
    c.dedupe_key,
    c.attempts,
    c.claim_count,
    c.lock_token,
    c.locked_until,
    ps.endpoint,
    ps.p256dh,
    ps.auth,
    COALESCE(ps.enabled, FALSE) AS subscription_enabled,
    en.anilist_id,
    en.season_number,
    en.episode_number,
    en.anime_title,
    en.route_id,
    en.episode_title,
    en.poster_url,
    en.thumbnail_url,
    en.airing_at,
    en.available_at,
    en.created_at
  FROM claimed c
  INNER JOIN public.episode_notifications en ON en.id = c.notification_id
  LEFT JOIN public.push_subscriptions ps ON ps.id = c.target_id;
END;
$$;

-- Lease renewal RPC guarded by active worker identity and fencing token
CREATE OR REPLACE FUNCTION public.renew_web_push_delivery_lease(
  p_delivery_id UUID,
  p_worker_id TEXT,
  p_lock_token UUID,
  p_lease_seconds INTEGER DEFAULT 60
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_lease_until TIMESTAMPTZ := pg_catalog.now() + pg_catalog.make_interval(secs => GREATEST(COALESCE(p_lease_seconds, 60), 15));
  v_rows INTEGER := 0;
BEGIN
  UPDATE public.notification_deliveries
  SET
    locked_until = v_lease_until,
    updated_at = v_now
  WHERE id = p_delivery_id
    AND status = 'pending'
    AND locked_by = p_worker_id
    AND lock_token = p_lock_token
    AND locked_until >= v_now;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

-- Conditional completion RPCs guarded by (locked_by, lock_token, locked_until >= now())
-- Attempts counter increments strictly when an actual send outcome is recorded.
CREATE OR REPLACE FUNCTION public.complete_web_push_delivery_sent(
  p_delivery_id UUID,
  p_worker_id TEXT,
  p_lock_token UUID,
  p_subscription_id UUID,
  p_provider_status INTEGER,
  p_sent_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_sent TIMESTAMPTZ := COALESCE(p_sent_at, pg_catalog.now());
  v_rows INTEGER := 0;
BEGIN
  UPDATE public.notification_deliveries
  SET
    status = 'sent',
    attempts = attempts + 1,
    provider_status = p_provider_status,
    sent_at = v_sent,
    locked_by = NULL,
    lock_token = NULL,
    locked_until = NULL,
    error_message = NULL,
    updated_at = v_now
  WHERE id = p_delivery_id
    AND status = 'pending'
    AND locked_by = p_worker_id
    AND lock_token = p_lock_token
    AND locked_until >= v_now;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN FALSE;
  END IF;

  IF p_subscription_id IS NOT NULL THEN
    -- Note: intentionally does NOT modify enabled_updated_at (trigger preserves OLD.enabled_updated_at)
    UPDATE public.push_subscriptions
    SET
      fail_count = 0,
      last_success_at = v_sent,
      last_error = NULL,
      updated_at = v_now
    WHERE id = p_subscription_id;
  END IF;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_web_push_delivery_retry(
  p_delivery_id UUID,
  p_worker_id TEXT,
  p_lock_token UUID,
  p_provider_status INTEGER,
  p_error_message TEXT,
  p_next_attempt_at TIMESTAMPTZ,
  p_max_attempts INTEGER DEFAULT 5
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_rows INTEGER := 0;
  v_max INTEGER := LEAST(GREATEST(COALESCE(p_max_attempts, 5), 1), 20);
BEGIN
  UPDATE public.notification_deliveries
  SET
    status = CASE WHEN attempts + 1 >= v_max THEN 'failed' ELSE 'pending' END,
    attempts = attempts + 1,
    provider_status = p_provider_status,
    next_attempt_at = COALESCE(p_next_attempt_at, v_now),
    locked_by = NULL,
    lock_token = NULL,
    locked_until = NULL,
    error_message = pg_catalog.left(COALESCE(p_error_message, 'Transient push failure'), 500),
    updated_at = v_now
  WHERE id = p_delivery_id
    AND status = 'pending'
    AND locked_by = p_worker_id
    AND lock_token = p_lock_token
    AND locked_until >= v_now;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_web_push_delivery_failed(
  p_delivery_id UUID,
  p_worker_id TEXT,
  p_lock_token UUID,
  p_provider_status INTEGER,
  p_error_message TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_rows INTEGER := 0;
BEGIN
  UPDATE public.notification_deliveries
  SET
    status = 'failed',
    attempts = attempts + 1,
    provider_status = p_provider_status,
    locked_by = NULL,
    lock_token = NULL,
    locked_until = NULL,
    error_message = pg_catalog.left(COALESCE(p_error_message, 'Permanent push failure'), 500),
    updated_at = v_now
  WHERE id = p_delivery_id
    AND status = 'pending'
    AND locked_by = p_worker_id
    AND lock_token = p_lock_token
    AND locked_until >= v_now;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_web_push_delivery_gone(
  p_delivery_id UUID,
  p_worker_id TEXT,
  p_lock_token UUID,
  p_subscription_id UUID,
  p_provider_status INTEGER,
  p_error_message TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_rows INTEGER := 0;
  v_err TEXT := pg_catalog.left(COALESCE(p_error_message, 'Subscription expired'), 500);
BEGIN
  UPDATE public.notification_deliveries
  SET
    status = 'skipped_gone',
    attempts = attempts + 1,
    provider_status = p_provider_status,
    locked_by = NULL,
    lock_token = NULL,
    locked_until = NULL,
    error_message = v_err,
    updated_at = v_now
  WHERE id = p_delivery_id
    AND status = 'pending'
    AND locked_by = p_worker_id
    AND lock_token = p_lock_token
    AND locked_until >= v_now;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN FALSE;
  END IF;

  IF p_subscription_id IS NOT NULL THEN
    -- Disables expired subscription; BEFORE UPDATE trigger updates enabled_updated_at on TRUE -> FALSE
    UPDATE public.push_subscriptions
    SET
      enabled = FALSE,
      enabled_updated_at = v_now,
      fail_count = fail_count + 1,
      last_error = v_err,
      updated_at = v_now
    WHERE id = p_subscription_id;
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_track_push_subscription_enabled_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_web_push_deliveries(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_enqueue_web_push_on_episode_notification() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reconcile_recent_web_push_deliveries(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_due_web_push_deliveries(TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.renew_web_push_delivery_lease(UUID, TEXT, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_web_push_delivery_sent(UUID, TEXT, UUID, UUID, INTEGER, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_web_push_delivery_retry(UUID, TEXT, UUID, INTEGER, TEXT, TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_web_push_delivery_failed(UUID, TEXT, UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_web_push_delivery_gone(UUID, TEXT, UUID, UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.enqueue_web_push_deliveries(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_recent_web_push_deliveries(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_due_web_push_deliveries(TEXT, INTEGER, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.renew_web_push_delivery_lease(UUID, TEXT, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_web_push_delivery_sent(UUID, TEXT, UUID, UUID, INTEGER, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_web_push_delivery_retry(UUID, TEXT, UUID, INTEGER, TEXT, TIMESTAMPTZ, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_web_push_delivery_failed(UUID, TEXT, UUID, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_web_push_delivery_gone(UUID, TEXT, UUID, UUID, INTEGER, TEXT) TO service_role;

-- Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
