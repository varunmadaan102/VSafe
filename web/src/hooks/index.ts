// VSafe Web - Hooks Barrel Export
export { useVSafeSerial, VSafeSerialProvider } from './useVSafeSerial';
export type { 
  VSafeSerialState, 
  VSafeSerialActions, 
  VSafeEvent, 
  SOSRecord,
  VSafeState,
  VSafeMode,
  VSafeEventType,
  VSafeTransport,
  AudioTransferState,
  AudioTransferStatus,
} from './useVSafeSerial';

export { useOfflineQueue } from './useOfflineQueue';
export type { OfflineQueueItem, OfflineQueueType } from '@/types';