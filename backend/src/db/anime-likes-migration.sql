-- ==========================================================================
-- 7Anime Native Like System Migration (Idempotent — run in Supabase SQL Editor)
-- Creates public.anime_likes keyed by Supabase auth user UUID + AniList anime ID.
-- ==========================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.anime_likes (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  anime_id INTEGER NOT NULL CHECK (anime_id > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_anime_likes_user_anime UNIQUE (user_id, anime_id)
);

CREATE INDEX IF NOT EXISTS idx_anime_likes_anime_id
  ON public.anime_likes(anime_id);

CREATE INDEX IF NOT EXISTS idx_anime_likes_user_id
  ON public.anime_likes(user_id);

ALTER TABLE public.anime_likes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.anime_likes FROM PUBLIC;
REVOKE ALL ON TABLE public.anime_likes FROM anon;
REVOKE UPDATE, TRUNCATE ON TABLE public.anime_likes FROM authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON TABLE public.anime_likes TO anon, authenticated;
GRANT INSERT, DELETE ON TABLE public.anime_likes TO authenticated;
GRANT ALL ON TABLE public.anime_likes TO service_role;

DROP POLICY IF EXISTS "Public can read aggregate anime likes" ON public.anime_likes;
CREATE POLICY "Public can read aggregate anime likes"
  ON public.anime_likes
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can insert own anime likes" ON public.anime_likes;
CREATE POLICY "Authenticated users can insert own anime likes"
  ON public.anime_likes
  FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Authenticated users can delete own anime likes" ON public.anime_likes;
CREATE POLICY "Authenticated users can delete own anime likes"
  ON public.anime_likes
  FOR DELETE
  USING ((SELECT auth.uid()) = user_id);

-- Refresh PostgREST schema cache immediately after DDL changes
NOTIFY pgrst, 'reload schema';
