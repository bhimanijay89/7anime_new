-- ==============================================================================
-- 7Anime — Harden handle_new_user() Signup Trigger on auth.users
-- Ensures profile creation on signup uses safe ON CONFLICT (id) DO UPDATE and
-- deterministic username collision fallback instead of throwing 500 trigger errors.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_requested_username TEXT;
  v_base_username      TEXT;
  v_candidate_username TEXT;
  v_display_name       TEXT;
  v_avatar_url         TEXT;
  v_attempt            INTEGER := 0;
BEGIN
  v_requested_username := NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'username'), '');
  v_base_username := COALESCE(
    v_requested_username,
    NULLIF(pg_catalog.btrim(pg_catalog.split_part(COALESCE(NEW.email, ''), '@', 1)), ''),
    'user'
  );

  v_display_name := COALESCE(
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'displayName'), ''),
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'full_name'), ''),
    v_base_username
  );

  v_avatar_url := COALESCE(
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'avatar_url'), ''),
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'picture'), ''),
    NULL
  );

  LOOP
    IF v_attempt = 0 THEN
      v_candidate_username := v_base_username;
    ELSE
      v_candidate_username := pg_catalog.left(v_base_username, 23) || '_' ||
        pg_catalog.substr(pg_catalog.md5(NEW.id::TEXT || ':' || v_attempt::TEXT), 1, 6);
    END IF;

    BEGIN
      INSERT INTO public.profiles (id, email, username, display_name, avatar_url)
      VALUES (
        NEW.id,
        COALESCE(NEW.email, ''),
        v_candidate_username,
        v_display_name,
        v_avatar_url
      )
      ON CONFLICT (id) DO UPDATE SET
        email        = COALESCE(NULLIF(EXCLUDED.email, ''), public.profiles.email),
        username     = COALESCE(public.profiles.username, EXCLUDED.username),
        display_name = COALESCE(public.profiles.display_name, EXCLUDED.display_name),
        avatar_url   = COALESCE(public.profiles.avatar_url, EXCLUDED.avatar_url),
        updated_at   = pg_catalog.now();

      RETURN NEW;
    EXCEPTION
      WHEN unique_violation THEN
        IF v_attempt >= 5 THEN
          RAISE;
        END IF;
        v_attempt := v_attempt + 1;
    END;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM authenticated;
  END IF;
END
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
