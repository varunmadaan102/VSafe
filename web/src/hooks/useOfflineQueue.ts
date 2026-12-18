"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { getOfflineQueueCount, getOfflineQueue, removeOfflineItem, incrementRetry } from "@/lib/offlineQueue";
import { api } from "@/lib/api";
import type { OfflineQueueItem, OfflineQueueType } from "@/types";

export function useOfflineQueue() {
  const [queueCount, setQueueCount] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [queueItems, setQueueItems] = useState<OfflineQueueItem[]>([]);
  const processQueueRef = useRef<() => Promise<void>>(async () => {});

  const refreshQueue = useCallback(async () => {
    const [count, items] = await Promise.all([
      getOfflineQueueCount(),
      getOfflineQueue(),
    ]);
    setQueueCount(count);
    setQueueItems(items);
  }, []);

  useEffect(() => {
    refreshQueue();
    const interval = setInterval(refreshQueue, 5000);
    return () => clearInterval(interval);
  }, [refreshQueue]);

  // Auto-sync when online
  useEffect(() => {
    const handleOnline = () => {
      if (queueCount > 0 && !isProcessing) {
        void processQueueRef.current();
      }
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [queueCount, isProcessing]);

  const processQueue = async () => {
    if (isProcessing || queueCount === 0) return;
    setIsProcessing(true);

    const items = await getOfflineQueue();
    
    for (const item of items) {
      try {
        await processQueueItem(item);
        await removeOfflineItem(item.id);
      } catch (error) {
        await incrementRetry(item.id);
        console.error("Failed to process queue item:", error);
      }
    }

    setIsProcessing(false);
    refreshQueue();
  };
  processQueueRef.current = processQueue;

  const processQueueItem = async (item: OfflineQueueItem) => {
    const payload = item.payload as any;
    
    switch (item.type) {
      case "sos_trigger":
        await api.createIncident({
          idempotency_key: item.idempotency_key!,
          latitude: payload.latitude,
          longitude: payload.longitude,
          accuracy_meters: payload.accuracy_meters,
          mode: payload.mode,
        });
        break;
      case "sos_cancel":
        await api.cancelIncident(payload.incident_id, payload.idempotency_key);
        break;
      case "streetlight_report":
        await api.createSafetyReport({
          latitude: payload.latitude,
          longitude: payload.longitude,
          condition: payload.condition,
          description: payload.description,
        });
        break;
      case "journey_checkin":
        await api.createJourneyCheckIn({
          destination_label: payload.destination_label,
          duration_seconds: payload.duration_seconds,
        });
        break;
      case "audio_evidence":
      case "gps_update":
        throw new Error(`Offline synchronization is not implemented for ${item.type}`);
    }
  };

  const manualSync = async () => {
    await processQueue();
  };

  return {
    queueCount,
    isProcessing,
    queueItems,
    refreshQueue,
    processQueue: manualSync,
  };
}