import type { PBTask, Task } from '../types.js';
import { taskToPBFields } from '../types.js';
import { E2EE_CONSTANTS, decryptTaskPayload, encryptTaskPayload } from './crypto.js';

export interface EncryptedPBTaskRecord {
  id: string;
  owner: string;
  task_id: string;
  client_updated_at: string;
  device_id: string;
  enc_version: number;
  key_version: number;
  ciphertext: string;
  created: string;
  updated: string;
}

export interface EncryptedTaskWriteBody {
  owner: string;
  task_id: string;
  client_updated_at: string;
  device_id: string;
  enc_version: 1;
  key_version: number;
  ciphertext: string;
}

function buildTaskPayload(fields: ReturnType<typeof taskToPBFields>): Record<string, unknown> {
  const { task_id: _tid, owner: _own, client_updated_at: _upd, device_id: _dev, ...rest } = fields;
  return { v: E2EE_CONSTANTS.PAYLOAD_VERSION, ...rest };
}

export function encryptTaskToWire(
  task: Task,
  ownerId: string,
  deviceId: string,
  dekBytes: Buffer,
  keyVersion: number,
  overrideClientUpdatedAt?: string,
): EncryptedTaskWriteBody {
  const fields = taskToPBFields(task, ownerId, deviceId);
  const clientUpdatedAt = overrideClientUpdatedAt ?? fields.client_updated_at;
  const ciphertext = encryptTaskPayload(
    dekBytes,
    {
      owner: ownerId,
      taskId: task.id,
      clientUpdatedAt,
      encVersion: E2EE_CONSTANTS.ENVELOPE_VERSION,
      keyVersion,
    },
    buildTaskPayload(fields),
  );
  return {
    owner: ownerId,
    task_id: task.id,
    client_updated_at: clientUpdatedAt,
    device_id: deviceId,
    enc_version: E2EE_CONSTANTS.ENVELOPE_VERSION,
    key_version: keyVersion,
    ciphertext,
  };
}

function asStr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNum(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : fallback;
}

function asArr<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function mapDecryptedTaskFields(wire: EncryptedPBTaskRecord, parsed: Record<string, unknown>): PBTask {
  return {
    id: wire.id,
    task_id: wire.task_id,
    owner: wire.owner,
    title: asStr(parsed.title),
    description: asStr(parsed.description),
    urgent: Boolean(parsed.urgent),
    important: Boolean(parsed.important),
    quadrant: asStr(parsed.quadrant, 'not-urgent-not-important'),
    due_date: asStr(parsed.due_date),
    completed: Boolean(parsed.completed),
    completed_at: asStr(parsed.completed_at),
    recurrence: asStr(parsed.recurrence, 'none'),
    tags: asArr<string>(parsed.tags),
    subtasks: asArr<PBTask['subtasks'][number]>(parsed.subtasks),
    dependencies: asArr<string>(parsed.dependencies),
    notification_enabled: typeof parsed.notification_enabled === 'boolean' ? parsed.notification_enabled : true,
    notify_before: asNum(parsed.notify_before),
    notification_sent: Boolean(parsed.notification_sent),
    last_notification_at: asStr(parsed.last_notification_at),
    snoozed_until: asStr(parsed.snoozed_until),
    saved_at: asStr(parsed.saved_at),
    focus_date: asStr(parsed.focus_date),
    focus_rank: asNum(parsed.focus_rank),
    estimated_minutes: asNum(parsed.estimated_minutes),
    time_spent: asNum(parsed.time_spent),
    time_entries: asArr<PBTask['time_entries'][number]>(parsed.time_entries),
    client_updated_at: wire.client_updated_at,
    client_created_at: asStr(parsed.client_created_at, wire.created),
    device_id: asStr(wire.device_id),
    created: asStr(wire.created),
    updated: asStr(wire.updated),
  };
}

export function decryptWireToPBTask(
  wire: EncryptedPBTaskRecord,
  dekBytes: Buffer,
): PBTask {
  const parsed = decryptTaskPayload(
    dekBytes,
    {
      owner: wire.owner,
      taskId: wire.task_id,
      clientUpdatedAt: wire.client_updated_at,
      encVersion: E2EE_CONSTANTS.ENVELOPE_VERSION,
      keyVersion: wire.key_version,
    },
    wire.ciphertext,
  );
  return mapDecryptedTaskFields(wire, parsed);
}
