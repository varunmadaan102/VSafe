-- ============================================================================
-- VSafe Supabase Schema — SOS Events Table
-- Run this in Supabase SQL Editor
-- ============================================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- SOS EVENTS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sos_events (
    -- Primary key
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

    -- Device identification
    device_id       TEXT NOT NULL,
    user_id         UUID REFERENCES auth.users(id) ON DELETE CASCADE,

    -- Event status
    status          TEXT NOT NULL CHECK (status IN ('active', 'disarmed')),

    -- Alert mode at time of event
    mode            TEXT NOT NULL CHECK (mode IN ('ALARM', 'SILENT')),

    -- Microphone peak amplitude (raw ADC units)
    mic_peak        BIGINT NOT NULL DEFAULT 0,

    -- GPS coordinates (nullable for indoor/denied scenarios)
    lat             DOUBLE PRECISION,
    lng             DOUBLE PRECISION,

    -- Accuracy radius in meters (if available)
    accuracy_m      DOUBLE PRECISION,

    -- Timestamps
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Optional metadata (firmware version, battery, etc.)
    metadata        JSONB DEFAULT '{}'::jsonb
);

ALTER TABLE public.sos_events
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

-- Indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_sos_events_device_created 
    ON public.sos_events (device_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sos_events_status 
    ON public.sos_events (status) WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_sos_events_location 
    ON public.sos_events (lat, lng) WHERE lat IS NOT NULL AND lng IS NOT NULL;

-- ============================================================================
-- UPDATED_AT TRIGGER
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_sos_events_updated_at ON public.sos_events;
CREATE TRIGGER update_sos_events_updated_at
    BEFORE UPDATE ON public.sos_events
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================================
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

-- ============================================================================
-- REALTIME PUBLICATION
-- ============================================================================
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'sos_events'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.sos_events;
    END IF;
END;
$$;

-- ============================================================================
-- HELPER VIEW: Active SOS Events
-- ============================================================================
CREATE OR REPLACE VIEW public.active_sos_events AS
SELECT 
    id,
    device_id,
    status,
    mode,
    mic_peak,
    lat,
    lng,
    accuracy_m,
    created_at,
    updated_at,
    metadata,
    EXTRACT(EPOCH FROM (NOW() - created_at))::BIGINT AS duration_seconds
FROM public.sos_events
WHERE status = 'active'
ORDER BY created_at DESC;

-- ============================================================================
-- HELPER FUNCTION: Get latest active SOS for a device
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_latest_active_sos(p_device_id TEXT)
RETURNS SETOF public.sos_events AS $$
BEGIN
    RETURN QUERY
    SELECT * FROM public.sos_events
    WHERE device_id = p_device_id
      AND status = 'active'
    ORDER BY created_at DESC
    LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================================
-- GRANTS
-- ============================================================================
REVOKE ALL ON public.sos_events FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.sos_events TO authenticated;
GRANT INSERT, UPDATE ON public.sos_events TO service_role;
REVOKE ALL ON public.active_sos_events FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_latest_active_sos(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_latest_active_sos(TEXT) TO service_role;

-- ============================================================================
-- COMMENTS
-- ============================================================================
COMMENT ON TABLE public.sos_events IS 'VSafe SOS trigger/disarm events with GPS and audio metadata';
COMMENT ON COLUMN public.sos_events.mic_peak IS 'Peak microphone amplitude (raw ADC units, 0-2M range after >>11 shift)';
COMMENT ON COLUMN public.sos_events.metadata IS 'Extensible JSON for firmware version, battery %, temperature, etc.';
COMMENT ON VIEW public.active_sos_events IS 'Currently active SOS incidents with computed duration';