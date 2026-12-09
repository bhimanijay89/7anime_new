-- ==============================================================================
-- 7Anime — Profile Cosmetics Columns & Indexes (Idempotent)
-- ==============================================================================

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS avatar_decoration TEXT DEFAULT 'none';

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS banner_effect TEXT DEFAULT 'none';

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS banner_url TEXT;

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS frame_style TEXT DEFAULT 'none';

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS username_glow TEXT;

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS visibility JSONB DEFAULT '{"publicProfile": true, "showComments": true, "showLibrary": true, "showSocial": true}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_profiles_avatar_decoration
  ON public.profiles (avatar_decoration);

CREATE INDEX IF NOT EXISTS idx_profiles_banner_effect
  ON public.profiles (banner_effect);
