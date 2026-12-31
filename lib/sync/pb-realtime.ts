/**
 * PocketBase realtime subscription manager
 *
 * Subscribes to the tasks collection via SSE (Server-Sent Events).
 * PocketBase SDK handles reconnection automatically. We filter out
 * "echo" events from the current device to prevent feedback loops.
 */

import { getPocketBase, getCurrentUserId } from './pocketbase-client';
import { applyRemoteChange } from './pb-sync-engine';
import { getRuntimeE2eeSnapshot, isRuntimeE2eePaused } from './e2ee-runtime';
import { getPocketBaseRealtimeEnvelope } from './task-mapper';
import { StaleSyncSessionError } from './sync-session';
import { createLogger } from '@/lib/logger';
import type { RecordSubscription, RecordModel } from 'pocketbase';

const logger = createLogger('SYNC_REALTIME');

type RealtimeCollection = 'tasks' | 'encrypted_tasks';

let unsubscribeFn: (() => void) | null = null;
let currentDeviceId: string | null = null;
let currentCollection: RealtimeCollection | null = null;
let subscriptionPromise: Promise<void> | null = null;
let subscriptionGeneration = 0;

function isSameSubscription(deviceId: string, collection: RealtimeCollection): boolean {
  return currentDeviceId === deviceId && currentCollection === collection;
}

function startCollectionSubscription(
  deviceId: string,
  targetCollection: RealtimeCollection,
  generation: number,
): Promise<void> {
  const pb = getPocketBase();
  const handler = targetCollection === 'encrypted_tasks'
    ? handleEncryptedRealtimeEvent
    : handleRealtimeEvent;

  return (async () => {
    const nextUnsubscribe = await pb.collection(targetCollection).subscribe('*', handler);
    if (generation !== subscriptionGeneration || !isSameSubscription(deviceId, targetCollection)) {
      nextUnsubscribe();
      return;
    }
    unsubscribeFn = nextUnsubscribe;
    logger.debug('Realtime subscription active', { collection: targetCollection });
  })();
}

/**
 * Start listening for realtime changes on the active sync collection (`tasks`
 * for plaintext accounts, `encrypted_tasks` when E2EE is unlocked and active).
 * Unsubscribes quietly while E2EE is locked, migrating, or rotating.
 */
export async function subscribe(deviceId: string): Promise<void> {
  const e2ee = getRuntimeE2eeSnapshot();
  if (isRuntimeE2eePaused(e2ee.state)) {
    unsubscribe();
    return;
  }
  const targetCollection: RealtimeCollection = e2ee.state === 'active' ? 'encrypted_tasks' : 'tasks';
  if (unsubscribeFn && isSameSubscription(deviceId, targetCollection)) return;
  if (subscriptionPromise && isSameSubscription(deviceId, targetCollection)) return subscriptionPromise;
  if (!getCurrentUserId()) {
    logger.warn('Cannot subscribe: not authenticated');
    return;
  }

  unsubscribe();
  const generation = ++subscriptionGeneration;
  currentDeviceId = deviceId;
  currentCollection = targetCollection;
  logger.debug('Subscribing to realtime task changes', { collection: targetCollection });

  const pending = startCollectionSubscription(deviceId, targetCollection, generation);
  subscriptionPromise = pending;
  try {
    await pending;
  } finally {
    if (subscriptionPromise === pending) subscriptionPromise = null;
  }
}

export function unsubscribe(): void {
  subscriptionGeneration++;
  subscriptionPromise = null;
  if (unsubscribeFn) {
    unsubscribeFn();
    unsubscribeFn = null;
    logger.debug('Unsubscribed from realtime');
  }
  currentDeviceId = null;
  currentCollection = null;
}

async function handleEncryptedRealtimeEvent(event: RecordSubscription<RecordModel>): Promise<void> {
  const record = getPocketBaseRealtimeEnvelope(event.record);
  if (!record) return;
  if (record.deviceId && currentDeviceId && record.deviceId === currentDeviceId) return;
  const userId = getCurrentUserId();
  if (record.ownerId !== userId) return;
  try {
    const { handleEncryptedRealtimeRecord } = await import('./e2ee/engine-runner');
    await handleEncryptedRealtimeRecord(
      event.action as 'create' | 'update' | 'delete',
      event.record,
      userId,
    );
  } catch (error) {
    if (error instanceof StaleSyncSessionError) return;
    logger.error(
      'Failed to apply encrypted realtime change',
      error instanceof Error ? error : new Error(String(error)),
      { action: event.action, taskId: record.taskId },
    );
  }
}


async function handleRealtimeEvent(event: RecordSubscription<RecordModel>): Promise<void> {
  // Validate the record shape before doing anything else. Fails closed on
  // missing / non-string fields — see realtimeRecordShape above.
  const record = getPocketBaseRealtimeEnvelope(event.record);
  if (!record) {
    logger.warn('Skipping malformed realtime event', { action: event.action });
    return;
  }

  // Skip echoes from this device to prevent feedback loops. Require both
  // sides non-empty so an empty/null currentDeviceId (cold-start race)
  // does not accidentally filter every legitimate event as an echo.
  if (record.deviceId && currentDeviceId && record.deviceId === currentDeviceId) {
    logger.debug('Skipping own-device echo', { action: event.action, taskId: record.taskId });
    return;
  }

  // Only process events for the current user. That user, captured on arrival,
  // is the session owner the write must still match when it runs.
  const userId = getCurrentUserId();
  if (record.ownerId !== userId) {
    return;
  }

  logger.debug('Realtime event received', {
    action: event.action,
    taskId: record.taskId,
    deviceId: record.deviceId,
  });

  try {
    await applyRemoteChange(event.action as 'create' | 'update' | 'delete', event.record, userId);
  } catch (error) {
    if (error instanceof StaleSyncSessionError) {
      logger.debug('Realtime change dropped: its sync session ended', { action: event.action });
      return;
    }
    logger.error(
      'Failed to apply realtime change',
      error instanceof Error ? error : new Error(String(error)),
      { action: event.action, taskId: record.taskId }
    );
  }
}
