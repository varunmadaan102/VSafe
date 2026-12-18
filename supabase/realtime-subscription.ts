/**
 * VSafe Supabase Realtime Subscription
 * TypeScript snippet for live dashboard updates
 * 
 * Usage:
 *   import { subscribeToSOSEvents, unsubscribeFromSOSEvents } from './realtime-subscription';
 *   
 *   // In component mount
 *   const unsubscribe = subscribeToSOSEvents('vsafe-esp32s3-001', (event) => {
 *     console.log('Live SOS event:', event);
 *     // Update UI state
 *   });
 *   
 *   // In component unmount
 *   unsubscribe();
 */

import { createClient, SupabaseClient, RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js';

// ============================================================================
// CONFIGURATION
// ============================================================================
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const DEVICE_ID = 'vsafe-esp32s3-001'; // Match your firmware

// ============================================================================
// TYPES
// ============================================================================
export interface SOSEvent {
  id: string;
  device_id: string;
  status: 'active' | 'disarmed';
  mode: 'ALARM' | 'SILENT';
  mic_peak: number;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  created_at: string;
  updated_at: string;
  metadata: Record<string, any>;
}

export type SOSStatus = 'active' | 'disarmed';
export type SOSMode = 'ALARM' | 'SILENT';

export interface RealtimeSOSPayload {
  new: SOSEvent | null;
  old: SOSEvent | null;
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
}

export type SOSRealtimeCallback = (payload: RealtimeSOSPayload) => void;

// ============================================================================
// SUPABASE CLIENT (singleton)
// ============================================================================
let supabase: SupabaseClient | null = null;

function getSupabase(): SupabaseClient {
  if (!supabase) {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      throw new Error('Supabase credentials not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY');
    }
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      realtime: {
        params: { eventsPerSecond: 10 }
      }
    });
  }
  return supabase;
}

// ============================================================================
// SUBSCRIPTION MANAGEMENT
// ============================================================================
let activeChannel: RealtimeChannel | null = null;

/**
 * Subscribe to realtime SOS events for a specific device
 * 
 * @param deviceId - The device ID to filter events for
 * @param callback - Called on every INSERT/UPDATE/DELETE
 * @returns Unsubscribe function
 */
export function subscribeToSOSEvents(
  deviceId: string = DEVICE_ID,
  callback: SOSRealtimeCallback
): () => void {
  const client = getSupabase();

  // Clean up existing channel if any
  if (activeChannel) {
    activeChannel.unsubscribe();
  }

  activeChannel = client
    .channel(`sos_events_${deviceId}`)
    .on(
      'postgres_changes',
      {
        event: '*',           // Listen to INSERT, UPDATE, DELETE
        schema: 'public',
        table: 'sos_events',
        filter: `device_id=eq.${deviceId}`
      },
      (payload: RealtimePostgresChangesPayload<SOSEvent>) => {
        const typedPayload: RealtimeSOSPayload = {
          new: payload.new as SOSEvent | null,
          old: payload.old as SOSEvent | null,
          eventType: payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE'
        };
        
        console.log('[VSafe Realtime] SOS event:', typedPayload);
        callback(typedPayload);
      }
    )
    .subscribe((status) => {
      console.log('[VSafe Realtime] Subscription status:', status);
      if (status === 'SUBSCRIBED') {
        console.log('[VSafe Realtime] Successfully subscribed to SOS events');
      } else if (status === 'CHANNEL_ERROR') {
        console.error('[VSafe Realtime] Channel error');
      } else if (status === 'TIMED_OUT') {
        console.warn('[VSafe Realtime] Connection timed out, retrying...');
      }
    });

  // Return unsubscribe function
  return () => {
    if (activeChannel) {
      activeChannel.unsubscribe();
      activeChannel = null;
      console.log('[VSafe Realtime] Unsubscribed from SOS events');
    }
  };
}

/**
 * Subscribe to ALL active SOS events across all devices (admin dashboard)
 */
export function subscribeToAllActiveSOS(
  callback: SOSRealtimeCallback
): () => void {
  const client = getSupabase();

  if (activeChannel) {
    activeChannel.unsubscribe();
  }

  activeChannel = client
    .channel('all_sos_events')
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'sos_events',
        filter: "status=eq.active"  // Only active incidents
      },
      (payload: RealtimePostgresChangesPayload<SOSEvent>) => {
        const typedPayload: RealtimeSOSPayload = {
          new: payload.new as SOSEvent | null,
          old: payload.old as SOSEvent | null,
          eventType: payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE'
        };
        
        console.log('[VSafe Realtime] Active SOS event:', typedPayload);
        callback(typedPayload);
      }
    )
    .subscribe();

  return () => {
    if (activeChannel) {
      activeChannel.unsubscribe();
      activeChannel = null;
    }
  };
}

/**
 * One-time fetch of recent SOS events
 */
export async function fetchRecentSOSEvents(
  deviceId: string = DEVICE_ID,
  limit: number = 50
): Promise<SOSEvent[]> {
  const client = getSupabase();

  const { data, error } = await client
    .from('sos_events')
    .select('*')
    .eq('device_id', deviceId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    console.error('[VSafe] Fetch SOS events error:', error);
    throw error;
  }

  return (data as SOSEvent[]) || [];
}

/**
 * Fetch currently active SOS for a device
 */
export async function fetchActiveSOS(
  deviceId: string = DEVICE_ID
): Promise<SOSEvent | null> {
  const client = getSupabase();

  const { data, error } = await client
    .from('sos_events')
    .select('*')
    .eq('device_id', deviceId)
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('[VSafe] Fetch active SOS error:', error);
    throw error;
  }

  return data as SOSEvent | null;
}

/**
 * Manually mark an SOS as disarmed (if hardware disarm fails)
 */
export async function markSOSDisarmed(
  eventId: string,
  mode: SOSMode = 'ALARM'
): Promise<void> {
  const client = getSupabase();

  const { error } = await client
    .from('sos_events')
    .update({
      status: 'disarmed',
      mode,
      updated_at: new Date().toISOString()
    })
    .eq('id', eventId);

  if (error) {
    console.error('[VSafe] Mark disarmed error:', error);
    throw error;
  }
}

// ============================================================================
// REACT HOOK WRAPPER (Optional - for React consumers)
// ============================================================================
/*
import { useEffect, useState, useCallback } from 'react';

export function useSOSEvents(deviceId: string = DEVICE_ID) {
  const [events, setEvents] = useState<SOSEvent[]>([]);
  const [activeEvent, setActiveEvent] = useState<SOSEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    // Initial fetch
    fetchRecentSOSEvents(deviceId)
      .then(data => {
        if (mounted) {
          setEvents(data);
          setActiveEvent(data.find(e => e.status === 'active') || null);
          setLoading(false);
        }
      })
      .catch(err => {
        if (mounted) {
          setError(err.message);
          setLoading(false);
        }
      });

    // Realtime subscription
    const unsubscribe = subscribeToSOSEvents(deviceId, (payload) => {
      if (!mounted) return;

      if (payload.eventType === 'INSERT' && payload.new) {
        setEvents(prev => [payload.new!, ...prev.slice(0, 49)]);
        if (payload.new.status === 'active') setActiveEvent(payload.new);
      } else if (payload.eventType === 'UPDATE' && payload.new) {
        setEvents(prev => prev.map(e => e.id === payload.new!.id ? payload.new! : e));
        if (payload.new.status === 'active') setActiveEvent(payload.new);
        else if (activeEvent?.id === payload.new.id) setActiveEvent(null);
      } else if (payload.eventType === 'DELETE' && payload.old) {
        setEvents(prev => prev.filter(e => e.id !== payload.old!.id));
        if (activeEvent?.id === payload.old.id) setActiveEvent(null);
      }
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [deviceId]);

  return { events, activeEvent, loading, error };
}
*/

// ============================================================================
// EXPORTS
// ============================================================================
export { getSupabase };
export type { SupabaseClient, RealtimeChannel } from '@supabase/supabase-js';