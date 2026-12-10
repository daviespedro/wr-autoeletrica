BEGIN;

CREATE TABLE IF NOT EXISTS public.system_keep_alive (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  last_ping_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.system_keep_alive (id) VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.system_keep_alive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.system_keep_alive FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ping_database()
RETURNS timestamptz
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.system_keep_alive SET last_ping_at = now() WHERE id = 1;
  SELECT now();
$$;

REVOKE ALL ON FUNCTION public.ping_database() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ping_database() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
