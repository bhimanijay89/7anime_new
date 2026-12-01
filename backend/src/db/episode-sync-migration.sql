-- ==============================================================================
-- 7Anime — Universal Episode Synchronization & Notification Schema
-- Execute this script in the Supabase Dashboard -> SQL Editor
-- Safe to run repeatedly (idempotent IF NOT EXISTS & policy guards).
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Schedule-driven Durable Synchronization Queue (per airing episode)
CREATE TABLE IF NOT EXISTS public.anime_sync_schedules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  anilist_id INTEGER NOT NULL,
  mal_id INTEGER,
  season_number INTEGER NOT NULL DEFAULT 1,
  episode_number INTEGER NOT NULL,
  route_id TEXT NOT NULL,
  anime_title TEXT NOT NULL,
  poster_url TEXT,
  banner_url TEXT,
  airing_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (
    status IN ('scheduled', 'synced')
  ),
  last_checked_at TIMESTAMPTZ,
  locked_until BIGINT,
  locked_by TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_sync_schedule UNIQUE (anilist_id, season_number, episode_number)
);

CREATE INDEX IF NOT EXISTS idx_sync_due
  ON public.anime_sync_schedules (status, airing_at);

-- 2. Synced Catalog Episodes (Purely Schedule-Driven, No Background Stream Probing)
--    Created immediately at airing time with fallback title ("Episode N") and poster thumbnail.
CREATE TABLE IF NOT EXISTS public.catalog_episodes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  anilist_id INTEGER NOT NULL,
  season_number INTEGER NOT NULL DEFAULT 1,
  episode_number INTEGER NOT NULL,
  route_id TEXT NOT NULL,
  anime_title TEXT NOT NULL,
  title TEXT NOT NULL,
  thumbnail_url TEXT,
  poster_url TEXT,
  airing_at BIGINT NOT NULL,
  metadata_verified BOOLEAN NOT NULL DEFAULT FALSE,
  source TEXT NOT NULL DEFAULT 'episode_sync',
  synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_catalog_episode UNIQUE (anilist_id, season_number, episode_number)
);

CREATE INDEX IF NOT EXISTS idx_catalog_episodes_anilist
  ON public.catalog_episodes (anilist_id, episode_number);

CREATE INDEX IF NOT EXISTS idx_catalog_episodes_recent
  ON public.catalog_episodes (airing_at DESC);

-- 3. Idempotent Episode Availability Notifications (At most once per episode)
CREATE TABLE IF NOT EXISTS public.episode_notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  anilist_id INTEGER NOT NULL,
  season_number INTEGER NOT NULL DEFAULT 1,
  episode_number INTEGER NOT NULL,
  anime_title TEXT NOT NULL,
  route_id TEXT NOT NULL,
  episode_title TEXT NOT NULL,
  poster_url TEXT,
  thumbnail_url TEXT,
  airing_at BIGINT NOT NULL,
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_episode_notification UNIQUE (anilist_id, season_number, episode_number)
);

CREATE INDEX IF NOT EXISTS idx_episode_notifications_recent
  ON public.episode_notifications (created_at DESC);

-- 4. User Episode Release Subscriptions (Bell Alerts per Anime)
CREATE TABLE IF NOT EXISTS public.user_anime_alerts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  anilist_id INTEGER NOT NULL,
  anime_title TEXT NOT NULL,
  route_id TEXT NOT NULL,
  poster_url TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_user_anime_alert UNIQUE (user_id, anilist_id)
);

-- Enable Row Level Security
ALTER TABLE public.anime_sync_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.episode_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_anime_alerts ENABLE ROW LEVEL SECURITY;

-- Public read policies for synced catalog & episode notifications
DROP POLICY IF EXISTS "Synced catalog episodes are publicly readable." ON public.catalog_episodes;
CREATE POLICY "Synced catalog episodes are publicly readable."
  ON public.catalog_episodes FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Episode notifications are publicly readable." ON public.episode_notifications;
CREATE POLICY "Episode notifications are publicly readable."
  ON public.episode_notifications FOR SELECT
  USING (true);

-- Per-user alert policies
DROP POLICY IF EXISTS "Users can view their own anime alerts." ON public.user_anime_alerts;
CREATE POLICY "Users can view their own anime alerts."
  ON public.user_anime_alerts FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage their own anime alerts." ON public.user_anime_alerts;
CREATE POLICY "Users can manage their own anime alerts."
  ON public.user_anime_alerts FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
