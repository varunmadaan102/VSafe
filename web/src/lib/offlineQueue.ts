import { openDB, DBSchema, IDBPDatabase } from "idb";
import type { OfflineQueueItem, OfflineQueueType } from "@/types";

interface OfflineQueueDB extends DBSchema {
  queue: {
    key: string;
    value: OfflineQueueItem;
    indexes: { "by-type": OfflineQueueType; "by-created": number };
  }
  pendingAudio: {
    key: string;
    value: {
      id: string;
      blob: Blob;
      metadata: { filename: string; incidentId?: string; clientSha256?: string };
    };
  }
}

let dbPromise: Promise<IDBPDatabase<OfflineQueueDB>> | null = null;

function getDB(): Promise<IDBPDatabase<OfflineQueueDB>> {
  if (!dbPromise) {
    dbPromise = openDB<OfflineQueueDB>("vsafe-offline", 1, {
      upgrade(db) {
        const queueStore = db.createObjectStore("queue", { keyPath: "id" });
        queueStore.createIndex("by-type", "type");
        queueStore.createIndex("by-created", "created_at");

        db.createObjectStore("pendingAudio", { keyPath: "id" });
      },
    });
  }
  return dbPromise;
}

export async function enqueueOfflineItem(item: Omit<OfflineQueueItem, "id" | "created_at" | "retries">): Promise<string> {
  const db = await getDB();
  const id = crypto.randomUUID();
  const fullItem: OfflineQueueItem = {
    ...item,
    id,
    created_at: Date.now(),
    retries: 0,
  };
  await db.put("queue", fullItem);
  return id;
}

export async function enqueueAudioBlob(
  blob: Blob,
  metadata: { filename: string; incidentId?: string; clientSha256?: string }
): Promise<string> {
  const db = await getDB();
  const id = crypto.randomUUID();
  await db.put("pendingAudio", { id, blob, metadata });
  return id;
}

export async function getPendingAudio(id: string): Promise<{ blob: Blob; metadata: { filename: string; incidentId?: string; clientSha256?: string } } | null> {
  const db = await getDB();
  const result = await db.get("pendingAudio", id);
  return result ?? null;
}

export async function deletePendingAudio(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("pendingAudio", id);
}

export async function getOfflineQueue(type?: OfflineQueueType): Promise<OfflineQueueItem[]> {
  const db = await getDB();
  if (type) {
    return db.getAllFromIndex("queue", "by-type", type);
  }
  return db.getAll("queue");
}

export async function getOfflineQueueCount(): Promise<number> {
  const db = await getDB();
  return db.count("queue");
}

export async function removeOfflineItem(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("queue", id);
}

export async function incrementRetry(id: string): Promise<void> {
  const db = await getDB();
  const item = await db.get("queue", id);
  if (item) {
    item.retries += 1;
    await db.put("queue", item);
  }
}

export async function clearOfflineQueue(): Promise<void> {
  const db = await getDB();
  await db.clear("queue");
  await db.clear("pendingAudio");
}