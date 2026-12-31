import type { RecordModel } from 'pocketbase';
import type { TaskRecord } from '@/lib/types';
import { pocketBaseToTaskRecord, type PBTaskRecord } from '../task-mapper';
import {
  E2EE_CONSTANTS,
  type EncryptedSubtaskV1,
  type EncryptedTaskPayloadV1,
  type EncryptedTimeEntryV1,
  type NonExtractableDekHandle,
} from './constants';
import { decryptTaskPayload, encryptTaskPayload } from './crypto';
import type { EncryptedTaskWireRecord } from './types';

function coerceString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function coerceBool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function coerceNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function coerceNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function coerceArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/**
 * Normalize a plaintext `tasks` record (either `PBTaskRecord` or raw migration
 * source `RecordModel`) into the canonical `GSD-E2EE-v1` JSON payload.
 */
export function buildEncryptedPayloadV1(
  source: Partial<PBTaskRecord> & Record<string, unknown>,
  fallbackCreatedAt: string,
): EncryptedTaskPayloadV1 {
  const rawCreated = coerceString(source.client_created_at);
  const createdAt = rawCreated && !Number.isNaN(Date.parse(rawCreated)) ? rawCreated : fallbackCreatedAt;
  return {
    v: E2EE_CONSTANTS.PAYLOAD_VERSION,
    title: coerceString(source.title),
    description: coerceString(source.description),
    urgent: coerceBool(source.urgent),
    important: coerceBool(source.important),
    quadrant: coerceString(source.quadrant, 'not-urgent-not-important'),
    due_date: coerceString(source.due_date),
    completed: coerceBool(source.completed),
    completed_at: coerceString(source.completed_at),
    recurrence: coerceString(source.recurrence, 'none'),
    tags: coerceArray<string>(source.tags),
    subtasks: coerceArray<EncryptedSubtaskV1>(source.subtasks),
    dependencies: coerceArray<string>(source.dependencies),
    notification_enabled: coerceBool(source.notification_enabled, true),
    notification_sent: coerceBool(source.notification_sent, false),
    notify_before: coerceNumber(source.notify_before, 15),
    last_notification_at: coerceString(source.last_notification_at),
    estimated_minutes: coerceNullableNumber(source.estimated_minutes),
    time_spent: coerceNumber(source.time_spent, 0),
    time_entries: coerceArray<EncryptedTimeEntryV1>(source.time_entries),
    snoozed_until: coerceString(source.snoozed_until),
    saved_at: coerceString(source.saved_at),
    focus_date: coerceString(source.focus_date),
    focus_rank: coerceNumber(source.focus_rank, 0),
    client_created_at: createdAt,
  };
}

export async function encryptTaskForWire(
  dek: NonExtractableDekHandle | Uint8Array,
  meta: {
    ownerId: string;
    taskId: string;
    keyVersion: number;
    clientUpdatedAt: string;
    deviceId: string;
  },
  payload: EncryptedTaskPayloadV1,
): Promise<{
  owner: string;
  task_id: string;
  client_updated_at: string;
  device_id: string;
  enc_version: 1;
  key_version: number;
  ciphertext: string;
}> {
  const ciphertext = await encryptTaskPayload(
    dek,
    {
      owner: meta.ownerId,
      taskId: meta.taskId,
      clientUpdatedAt: meta.clientUpdatedAt,
      encVersion: E2EE_CONSTANTS.ENVELOPE_VERSION,
      keyVersion: meta.keyVersion,
    },
    payload,
  );
  return {
    owner: meta.ownerId,
    task_id: meta.taskId,
    client_updated_at: meta.clientUpdatedAt,
    device_id: meta.deviceId,
    enc_version: E2EE_CONSTANTS.ENVELOPE_VERSION,
    key_version: meta.keyVersion,
    ciphertext,
  };
}

function isValidWireEnvelope(wire: EncryptedTaskWireRecord): boolean {
  return Boolean(
    wire.enc_version === E2EE_CONSTANTS.ENVELOPE_VERSION &&
    wire.owner &&
    wire.task_id &&
    wire.client_updated_at &&
    wire.ciphertext,
  );
}

/**
 * Decrypt an `encrypted_tasks` wire record into a synthesized `RecordModel`
 * (using the RAW unclamped `wire.client_updated_at` in AAD!) so existing
 * `pocketBaseToTaskRecord` validation, clock clamping, and local reminder
 * preservation remain 100% single-sourced.
 */
export async function decryptWireToRecordModel(
  dek: NonExtractableDekHandle | Uint8Array,
  wire: EncryptedTaskWireRecord,
): Promise<RecordModel | null> {
  if (!isValidWireEnvelope(wire)) return null;
  try {
    const parsed = await decryptTaskPayload(
      dek,
      {
        owner: wire.owner,
        taskId: wire.task_id,
        clientUpdatedAt: wire.client_updated_at,
        encVersion: E2EE_CONSTANTS.ENVELOPE_VERSION,
        keyVersion: wire.key_version,
      },
      wire.ciphertext,
    );
    return {
      ...parsed,
      id: wire.id,
      collectionId: 'encrypted_tasks',
      collectionName: 'encrypted_tasks',
      owner: wire.owner,
      task_id: wire.task_id,
      client_updated_at: wire.client_updated_at,
      device_id: wire.device_id ?? '',
      created: wire.created ?? '',
      updated: wire.updated ?? '',
    } as unknown as RecordModel;
  } catch {
    return null;
  }
}

export async function decryptWireToTaskRecord(
  dek: NonExtractableDekHandle | Uint8Array,
  wire: EncryptedTaskWireRecord,
  existingLocal?: TaskRecord | null,
): Promise<{ record: RecordModel; task: TaskRecord } | null> {
  const record = await decryptWireToRecordModel(dek, wire);
  if (!record) return null;
  const task = pocketBaseToTaskRecord(record, existingLocal ?? null);
  return task ? { record, task } : null;
}
