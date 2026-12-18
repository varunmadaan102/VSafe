-- Restrict browser access to SOS rows owned by the authenticated user.
-- Existing rows stay unowned and therefore invisible to authenticated clients.
ALTER TABLE public.sos_events
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.sos_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read SOS events" ON public.sos_events;
DROP POLICY IF EXISTS "Users can read own SOS events" ON public.sos_events;
DROP POLICY IF EXISTS "Users can insert own SOS events" ON public.sos_events;
DROP POLICY IF EXISTS "Users can update own SOS events" ON public.sos_events;
DROP POLICY IF EXISTS "Service role can insert SOS events" ON public.sos_events;
DROP POLICY IF EXISTS "Service role can update SOS events" ON public.sos_events;

CREATE POLICY "Users can read own SOS events"
    ON public.sos_events
    FOR SELECT
    TO authenticated
    USING (user_id = auth.uid());

CREATE POLICY "Users can insert own SOS events"
    ON public.sos_events
    FOR INSERT
    TO authenticated
    WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users can update own SOS events"
    ON public.sos_events
    FOR UPDATE
    TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

REVOKE ALL ON public.sos_events FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.sos_events TO authenticated;
GRANT INSERT, UPDATE ON public.sos_events TO service_role;
REVOKE ALL ON public.active_sos_events FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_latest_active_sos(TEXT) FROM PUBLIC, anon, authenticated;
