-- ==============================================================================
-- 7Anime — Idempotent Watchlist, Favorites, History & Profiles Grants + RLS Fix
-- Resolves SQLSTATE 42501: "permission denied for table watchlist" for authenticated users.
-- ==============================================================================

-- 1. Schema, table, and sequence grants
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO authenticated;

-- Keep public catalog/aggregate reads working cleanly for anon while protecting user-owned tables
DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON TABLE public.profiles TO anon';
  END IF;
  IF to_regclass('public.anime_likes') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON TABLE public.anime_likes TO anon';
  END IF;
  IF to_regclass('public.catalog_episodes') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON TABLE public.catalog_episodes TO anon';
  END IF;
  IF to_regclass('public.episode_notifications') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON TABLE public.episode_notifications TO anon';
  END IF;
END
$$;

-- 2. Owner-scoped RLS policies on public.watchlist
ALTER TABLE IF EXISTS public.watchlist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own watchlist." ON public.watchlist;
DROP POLICY IF EXISTS "Users can insert into their own watchlist." ON public.watchlist;
DROP POLICY IF EXISTS "Users can update their own watchlist entries." ON public.watchlist;
DROP POLICY IF EXISTS "Users can delete from their own watchlist." ON public.watchlist;
DROP POLICY IF EXISTS "Authenticated users manage own watchlist" ON public.watchlist;

CREATE POLICY "Authenticated users manage own watchlist"
  ON public.watchlist
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

-- 3. Owner-scoped RLS policies on public.watch_history
ALTER TABLE IF EXISTS public.watch_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own watch history." ON public.watch_history;
DROP POLICY IF EXISTS "Users can insert their own watch progress." ON public.watch_history;
DROP POLICY IF EXISTS "Users can update their own watch progress." ON public.watch_history;
DROP POLICY IF EXISTS "Users can delete their own watch history." ON public.watch_history;
DROP POLICY IF EXISTS "Authenticated users manage own watch_history" ON public.watch_history;

CREATE POLICY "Authenticated users manage own watch_history"
  ON public.watch_history
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

-- 4. Owner-scoped RLS policies on public.library_folders (if present)
DO $$
BEGIN
  IF to_regclass('public.library_folders') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.library_folders ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Authenticated users manage own library_folders" ON public.library_folders';
    EXECUTE 'CREATE POLICY "Authenticated users manage own library_folders" ON public.library_folders FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)';
  END IF;
END
$$;

-- 5. Owner-scoped RLS policies on public.favorites and public.history (if present)
DO $$
BEGIN
  IF to_regclass('public.favorites') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.favorites ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Authenticated users manage own favorites" ON public.favorites';
    EXECUTE 'CREATE POLICY "Authenticated users manage own favorites" ON public.favorites FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)';
  END IF;

  IF to_regclass('public.history') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.history ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Authenticated users manage own history" ON public.history';
    EXECUTE 'CREATE POLICY "Authenticated users manage own history" ON public.history FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)';
  END IF;
END
$$;

-- 6. Owner-scoped RLS policies on public.profiles (public read, owner write)
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public profiles are viewable by everyone." ON public.profiles;
CREATE POLICY "Public profiles are viewable by everyone."
  ON public.profiles
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "Users can insert their own profile." ON public.profiles;
CREATE POLICY "Users can insert their own profile."
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "Users can update their own profile." ON public.profiles;
CREATE POLICY "Users can update their own profile."
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);

-- 7. Notify PostgREST to reload schema and role permissions
NOTIFY pgrst, 'reload schema';
