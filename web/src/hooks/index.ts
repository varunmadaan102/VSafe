// VSafe Web - Hooks Barrel Export
export { useVSafeSerial } from './useVSafeSerial';
export type { 
  VSafeSerialState, 
  VSafeSerialActions, 
  VSafeEvent, 
  SOSRecord,
  VSafeState,
  VSafeMode,
  VSafeEventType
} from './useVSafeSerial';

export { useOfflineQueue } from './useOfflineQueue';
export type { OfflineQueueItem, OfflineQueueType } from '@/types';