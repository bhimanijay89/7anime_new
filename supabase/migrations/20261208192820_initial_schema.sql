-- ==============================================================================
-- 7Anime — Idempotent Initial Core Schema Migration
-- Safe to run on both fresh databases and existing production databases.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. User Profiles Table (Linked to Supabase auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  username TEXT UNIQUE,
  display_name TEXT,
  avatar_url TEXT,
  bio TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public profiles are viewable by everyone." ON public.profiles;
CREATE POLICY "Public profiles are viewable by everyone."
  ON public.profiles FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Users can insert their own profile." ON public.profiles;
CREATE POLICY "Users can insert their own profile."
  ON public.profiles FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "Users can update their own profile." ON public.profiles;
CREATE POLICY "Users can update their own profile."
  ON public.profiles FOR UPDATE
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);

-- 2. Anime Watchlist Table
CREATE TABLE IF NOT EXISTS public.watchlist (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  anime_id INTEGER NOT NULL,
  anime_title TEXT NOT NULL,
  poster_url TEXT,
  format TEXT,
  status TEXT NOT NULL CHECK (status IN ('watching', 'completed', 'plan_to_watch', 'dropped', 'on_hold')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT uq_user_anime UNIQUE (user_id, anime_id)
);

CREATE INDEX IF NOT EXISTS idx_watchlist_user_status_updated
  ON public.watchlist(user_id, status, updated_at DESC);

ALTER TABLE public.watchlist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own watchlist." ON public.watchlist;
CREATE POLICY "Users can view their own watchlist."
  ON public.watchlist FOR SELECT
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can insert into their own watchlist." ON public.watchlist;
CREATE POLICY "Users can insert into their own watchlist."
  ON public.watchlist FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own watchlist entries." ON public.watchlist;
CREATE POLICY "Users can update their own watchlist entries."
  ON public.watchlist FOR UPDATE
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete from their own watchlist." ON public.watchlist;
CREATE POLICY "Users can delete from their own watchlist."
  ON public.watchlist FOR DELETE
  USING ((SELECT auth.uid()) = user_id);

-- 3. Watch Progress & History Table
CREATE TABLE IF NOT EXISTS public.watch_history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  anime_id INTEGER NOT NULL,
  anime_title TEXT NOT NULL,
  episode_number INTEGER NOT NULL,
  progress_seconds INTEGER DEFAULT 0,
  duration_seconds INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT uq_user_anime_episode UNIQUE (user_id, anime_id, episode_number)
);

CREATE INDEX IF NOT EXISTS idx_watch_history_user_updated
  ON public.watch_history(user_id, updated_at DESC);

ALTER TABLE public.watch_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own watch history." ON public.watch_history;
CREATE POLICY "Users can view their own watch history."
  ON public.watch_history FOR SELECT
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can insert their own watch progress." ON public.watch_history;
CREATE POLICY "Users can insert their own watch progress."
  ON public.watch_history FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own watch progress." ON public.watch_history;
CREATE POLICY "Users can update their own watch progress."
  ON public.watch_history FOR UPDATE
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own watch history." ON public.watch_history;
CREATE POLICY "Users can delete their own watch history."
  ON public.watch_history FOR DELETE
  USING ((SELECT auth.uid()) = user_id);

-- 4. Native 7Anime Likes Table
CREATE TABLE IF NOT EXISTS public.anime_likes (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  anime_id INTEGER NOT NULL CHECK (anime_id > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_anime_likes_user_anime UNIQUE (user_id, anime_id)
);

CREATE INDEX IF NOT EXISTS idx_anime_likes_anime_id ON public.anime_likes(anime_id);
CREATE INDEX IF NOT EXISTS idx_anime_likes_user_id ON public.anime_likes(user_id);

ALTER TABLE public.anime_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read aggregate anime likes" ON public.anime_likes;
CREATE POLICY "Public can read aggregate anime likes"
  ON public.anime_likes FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can insert own anime likes" ON public.anime_likes;
CREATE POLICY "Authenticated users can insert own anime likes"
  ON public.anime_likes FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Authenticated users can delete own anime likes" ON public.anime_likes;
CREATE POLICY "Authenticated users can delete own anime likes"
  ON public.anime_likes FOR DELETE
  USING ((SELECT auth.uid()) = user_id);

-- 5. User Episode Release Subscriptions & Episode Notifications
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
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'synced')),
  last_checked_at TIMESTAMPTZ,
  locked_until BIGINT,
  locked_by TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_sync_schedule UNIQUE (anilist_id, season_number, episode_number)
);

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

ALTER TABLE public.anime_sync_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.episode_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_anime_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Synced catalog episodes are publicly readable." ON public.catalog_episodes;
CREATE POLICY "Synced catalog episodes are publicly readable."
  ON public.catalog_episodes FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Episode notifications are publicly readable." ON public.episode_notifications;
CREATE POLICY "Episode notifications are publicly readable."
  ON public.episode_notifications FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Users can view their own anime alerts." ON public.user_anime_alerts;
CREATE POLICY "Users can view their own anime alerts."
  ON public.user_anime_alerts FOR SELECT
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can manage their own anime alerts." ON public.user_anime_alerts;
CREATE POLICY "Users can manage their own anime alerts."
  ON public.user_anime_alerts FOR ALL
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);
