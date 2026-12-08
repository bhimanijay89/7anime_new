-- ==============================================================================
-- 7Anime — Library, Watchlist, History, Likes & Profiles RLS Audit Migration
-- Idempotent — Review and execute in Supabase Dashboard -> SQL Editor when ready.
-- Does NOT alter existing user records or break public catalog reads.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ------------------------------------------------------------------------------
-- 1. Tighten RLS & Privileges on public.profiles
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.profiles FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON TABLE public.profiles TO anon, authenticated;
GRANT INSERT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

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

-- ------------------------------------------------------------------------------
-- 2. Harden public.watchlist (Deduplicated Statuses + Strict User Ownership RLS)
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.watchlist ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_user_anime' AND conrelid = 'public.watchlist'::regclass
  ) THEN
    ALTER TABLE public.watchlist
      ADD CONSTRAINT uq_user_anime UNIQUE (user_id, anime_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_watchlist_user_status_updated
  ON public.watchlist(user_id, status, updated_at DESC);

REVOKE ALL ON TABLE public.watchlist FROM PUBLIC;
REVOKE ALL ON TABLE public.watchlist FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.watchlist TO authenticated;
GRANT ALL ON TABLE public.watchlist TO service_role;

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

-- ------------------------------------------------------------------------------
-- 3. Harden public.watch_history (Recently Watched & Episode Resume Activity)
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.watch_history ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_user_anime_episode' AND conrelid = 'public.watch_history'::regclass
  ) THEN
    ALTER TABLE public.watch_history
      ADD CONSTRAINT uq_user_anime_episode UNIQUE (user_id, anime_id, episode_number);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_watch_history_user_updated
  ON public.watch_history(user_id, updated_at DESC);

REVOKE ALL ON TABLE public.watch_history FROM PUBLIC;
REVOKE ALL ON TABLE public.watch_history FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.watch_history TO authenticated;
GRANT ALL ON TABLE public.watch_history TO service_role;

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

-- ------------------------------------------------------------------------------
-- 4. Custom User Library Folders Table (Optional Cross-Device Folder Sync)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.library_folders (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  item_ids TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, folder_id)
);

CREATE INDEX IF NOT EXISTS idx_library_folders_user_created
  ON public.library_folders(user_id, created_at ASC);

ALTER TABLE public.library_folders ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.library_folders FROM PUBLIC;
REVOKE ALL ON TABLE public.library_folders FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.library_folders TO authenticated;
GRANT ALL ON TABLE public.library_folders TO service_role;

DROP POLICY IF EXISTS "Users can view their own library folders." ON public.library_folders;
CREATE POLICY "Users can view their own library folders."
  ON public.library_folders FOR SELECT
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can insert their own library folders." ON public.library_folders;
CREATE POLICY "Users can insert their own library folders."
  ON public.library_folders FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own library folders." ON public.library_folders;
CREATE POLICY "Users can update their own library folders."
  ON public.library_folders FOR UPDATE
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own library folders." ON public.library_folders;
CREATE POLICY "Users can delete their own library folders."
  ON public.library_folders FOR DELETE
  USING ((SELECT auth.uid()) = user_id);

NOTIFY pgrst, 'reload schema';
