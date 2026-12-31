import type { RecordModel } from 'pocketbase';
import { SYNC_CONFIG } from '@/lib/constants/sync';
import { forgetRefusedToken, getPocketBase } from '../pocketbase-client';
import { isSessionRefusal } from '../error-categorizer';
import { SessionRejectedError, assertSafeRecordId, escapeFilterValue } from '../pb-sync-helpers';
import type { RemoteTaskIndexEntry } from '../types';
import type { EncryptedTaskWireRecord, VaultRecord, VaultStatusResponse } from './types';

const BATCH_TIMEOUT_MS = 90_000;

export interface CreateVaultBody {
  vault_uuid: string;
  kdf: 'pbkdf2-sha256';
  kdf_params: { iterations: number };
  kdf_salt: string;
  recovery_salt: string;
  vault_auth_salt: string;
  wrapped_dek_passphrase: string;
  wrapped_dek_recovery: string;
  vault_auth_hash: string;
  device_id?: string;
}

export interface UpdateVaultBody {
  expected_vault_version: number;
  auth_proof: string;
  next_auth_hash: string;
  kdf?: 'pbkdf2-sha256';
  kdf_params?: { iterations: number };
  kdf_salt?: string;
  wrapped_dek_passphrase?: string;
  recovery_salt?: string;
  wrapped_dek_recovery?: string;
}

export interface ResetVaultBody {
  confirm: 'RESET_VAULT';
  vault: CreateVaultBody;
}

export interface MigrationBatchItem {
  task_id: string;
  client_updated_at: string;
  device_id: string;
  enc_version: 1;
  key_version: number;
  ciphertext: string;
}

export interface StartRotationBody {
  expected_vault_version: number;
  auth_proof: string;
  next_auth_hash: string;
  pending_key_version: number;
  pending_passphrase_version: number;
  pending_recovery_version: number;
  pending_kdf: 'pbkdf2-sha256';
  pending_kdf_params: { iterations: number };
  pending_kdf_salt: string;
  pending_recovery_salt: string;
  pending_vault_auth_salt: string;
  pending_wrapped_dek_passphrase: string;
  pending_wrapped_dek_recovery: string;
  pending_vault_auth_hash: string;
  device_id?: string;
}

export interface RotationBatchItem {
  task_id: string;
  expected_version: string;
  key_version: number;
  ciphertext: string;
}

export interface FinalizeRotationBody {
  expected_vault_version: number;
  pending_auth_proof: string;
  next_new_auth_hash: string;
}

export interface AbortRotationBody {
  expected_vault_version: number;
  auth_proof: string;
  next_auth_hash: string;
}

export interface EncryptedTaskWriteData {
  owner?: string;
  task_id?: string;
  client_updated_at: string;
  device_id: string;
  enc_version: 1;
  key_version: number;
  ciphertext: string;
}

function httpStatus(error: unknown): number | undefined {
  return (error as { status?: number } | null)?.status;
}

export function extractErrorCode(error: unknown): string | null {
  const response = (error as { response?: { data?: { code?: unknown } } } | null)?.response;
  const code = response?.data?.code;
  return typeof code === 'string' ? code : null;
}

function legacyFallbackVaultStatus(): VaultStatusResponse {
  return {
    hasVault: false,
    enrollEnabled: false,
    accountMode: 'legacy_opt_in',
    vault: null,
  };
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

async function sendAuthed<T>(
  path: string,
  options: { method: string; body?: unknown; timeoutMs?: number },
): Promise<T> {
  const pb = getPocketBase();
  const sentToken = pb.authStore.token;
  try {
    return await pb.send<T>(path, {
      method: options.method,
      ...(options.body !== undefined ? { body: options.body } : {}),
      ...(options.timeoutMs ? { signal: timeoutSignal(options.timeoutMs) } : {}),
    });
  } catch (error) {
    if (isSessionRefusal(error)) {
      forgetRefusedToken(pb, sentToken);
      throw new SessionRejectedError();
    }
    throw error;
  }
}

export async function fetchVaultStatus(): Promise<VaultStatusResponse> {
  try {
    const raw = await sendAuthed<Partial<VaultStatusResponse> | undefined>('/api/gsd/e2ee/vault', {
      method: 'GET',
    });
    if (!raw || typeof raw.hasVault !== 'boolean') {
      return legacyFallbackVaultStatus();
    }
    return {
      hasVault: raw.hasVault,
      enrollEnabled: Boolean(raw.enrollEnabled),
      accountMode: raw.accountMode ?? (raw.hasVault ? 'e2ee' : 'legacy_opt_in'),
      vault: raw.vault ?? null,
    };
  } catch (error) {
    if (httpStatus(error) === 404) {
      return legacyFallbackVaultStatus();
    }
    throw error;
  }
}

export async function deferE2eeEnrollment(): Promise<void> {
  await sendAuthed<void>('/api/gsd/e2ee/defer', { method: 'POST' });
}

export async function createRemoteVault(body: CreateVaultBody): Promise<VaultRecord> {
  const res = await sendAuthed<{ vault: VaultRecord }>('/api/gsd/e2ee/vault', {
    method: 'POST',
    body,
  });
  return res.vault;
}

export async function updateRemoteVault(body: UpdateVaultBody): Promise<VaultRecord> {
  const res = await sendAuthed<{ vault: VaultRecord }>('/api/gsd/e2ee/vault', {
    method: 'PATCH',
    body,
  });
  return res.vault;
}

export async function resetRemoteVault(body: ResetVaultBody): Promise<VaultRecord> {
  const res = await sendAuthed<{ vault: VaultRecord }>('/api/gsd/e2ee/vault/reset', {
    method: 'POST',
    body,
    timeoutMs: BATCH_TIMEOUT_MS,
  });
  return res.vault;
}

export async function revokeOtherSessions(): Promise<string> {
  const pb = getPocketBase();
  const res = await sendAuthed<{ token: string }>('/api/gsd/sessions/revoke-others', {
    method: 'POST',
  });
  if (typeof res?.token === 'string' && res.token.length > 0) {
    pb.authStore.save(res.token, pb.authStore.record);
  }
  return res.token;
}

export async function fetchMigrationSourcePage(
  page: number,
  perPage = 200,
): Promise<{ page: number; perPage: number; totalItems: number; totalPages: number; items: RecordModel[] }> {
  return sendAuthed(`/api/gsd/e2ee/migration-source?page=${page}&perPage=${perPage}`, {
    method: 'GET',
    timeoutMs: BATCH_TIMEOUT_MS,
  });
}

export async function uploadMigrationBatch(
  deviceId: string,
  items: MigrationBatchItem[],
  forceTakeover = false,
): Promise<{ upserted: number }> {
  return sendAuthed('/api/gsd/e2ee/migrate-batch', {
    method: 'POST',
    body: { device_id: deviceId, items, ...(forceTakeover ? { forceTakeover: true } : {}) },
    timeoutMs: BATCH_TIMEOUT_MS,
  });
}

export async function finalizeRemoteMigration(): Promise<{ migratedCount: number; migratedAt: string }> {
  return sendAuthed('/api/gsd/e2ee/finalize-migration', {
    method: 'POST',
    timeoutMs: BATCH_TIMEOUT_MS,
  });
}

export async function abortRemoteMigration(): Promise<void> {
  await sendAuthed('/api/gsd/e2ee/abort-migration', {
    method: 'POST',
    timeoutMs: BATCH_TIMEOUT_MS,
  });
}

export async function startRemoteRotation(
  body: StartRotationBody,
): Promise<{ state: VaultRecord['state']; remaining: number; vault: VaultRecord }> {
  return sendAuthed('/api/gsd/e2ee/rotation/start', {
    method: 'POST',
    body,
    timeoutMs: BATCH_TIMEOUT_MS,
  });
}

export async function fetchRotationSourceBatch(
  perPage = 100,
): Promise<{ remaining: number; items: EncryptedTaskWireRecord[] }> {
  return sendAuthed(`/api/gsd/e2ee/rotation/source?perPage=${perPage}`, {
    method: 'GET',
    timeoutMs: BATCH_TIMEOUT_MS,
  });
}

export async function uploadRotationBatch(
  deviceId: string,
  items: RotationBatchItem[],
  forceTakeover = false,
): Promise<{ staged: number }> {
  return sendAuthed('/api/gsd/e2ee/rotation/batch', {
    method: 'POST',
    body: { device_id: deviceId, items, ...(forceTakeover ? { forceTakeover: true } : {}) },
    timeoutMs: BATCH_TIMEOUT_MS,
  });
}

export async function finalizeRemoteRotation(body: FinalizeRotationBody): Promise<VaultRecord> {
  const res = await sendAuthed<{ vault: VaultRecord }>('/api/gsd/e2ee/rotation/finalize', {
    method: 'POST',
    body,
    timeoutMs: BATCH_TIMEOUT_MS,
  });
  return res.vault;
}

export async function abortRemoteRotation(body: AbortRotationBody): Promise<VaultRecord> {
  const res = await sendAuthed<{ vault: VaultRecord }>('/api/gsd/e2ee/rotation/abort', {
    method: 'POST',
    body,
    timeoutMs: BATCH_TIMEOUT_MS,
  });
  return res.vault;
}

export async function fetchBoundedEncryptedTasks(options: {
  filter: string;
  sort: string;
  fields?: string;
}): Promise<EncryptedTaskWireRecord[]> {
  const collection = getPocketBase().collection('encrypted_tasks');
  const records: EncryptedTaskWireRecord[] = [];
  let pageNumber = 1;
  let expectedTotal: number | null = null;

  while (true) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- bounded sequential pagination
    const rawPage = await collection.getList(pageNumber, SYNC_CONFIG.REMOTE_TASK_PAGE_SIZE, options);
    if (Array.isArray(rawPage)) {
      if (rawPage.length > SYNC_CONFIG.MAX_REMOTE_TASKS) {
        throw new Error('Encrypted task collection exceeds supported maximum');
      }
      return rawPage as unknown as EncryptedTaskWireRecord[];
    }
    if (rawPage.totalItems > SYNC_CONFIG.MAX_REMOTE_TASKS) {
      throw new Error('Encrypted task collection exceeds supported maximum');
    }
    if (expectedTotal !== null && rawPage.totalItems !== expectedTotal) {
      throw new Error('Encrypted task collection changed during pagination');
    }
    expectedTotal = rawPage.totalItems;
    records.push(...(rawPage.items as unknown as EncryptedTaskWireRecord[]));
    if (pageNumber >= rawPage.totalPages) break;
    if (rawPage.items.length === 0) throw new Error('Encrypted task pagination made no progress');
    pageNumber += 1;
  }
  return records;
}

export async function fetchEncryptedTaskIndex(ownerId: string): Promise<{
  index: Map<string, RemoteTaskIndexEntry>;
  fetchSucceeded: boolean;
}> {
  assertSafeRecordId(ownerId, 'ownerId');
  const index = new Map<string, RemoteTaskIndexEntry>();
  try {
    const records = await fetchBoundedEncryptedTasks({
      filter: `owner = "${escapeFilterValue(ownerId)}"`,
      sort: 'task_id,id',
      fields: 'id,task_id,client_updated_at',
    });
    for (const r of records) {
      if (!r.id || !r.task_id || !r.client_updated_at || index.has(r.task_id)) {
        throw new Error('Encrypted task index malformed');
      }
      index.set(r.task_id, { pbRecordId: r.id, clientUpdatedAt: r.client_updated_at });
    }
    return { index, fetchSucceeded: true };
  } catch {
    return { index: new Map(), fetchSucceeded: false };
  }
}

export async function fetchEncryptedTaskEntry(
  ownerId: string,
  taskId: string,
): Promise<{ entry: RemoteTaskIndexEntry | null; fetchSucceeded: boolean }> {
  assertSafeRecordId(ownerId, 'ownerId');
  assertSafeRecordId(taskId, 'taskId');
  try {
    const record = await getPocketBase().collection('encrypted_tasks').getFirstListItem(
      `owner = "${escapeFilterValue(ownerId)}" && task_id = "${escapeFilterValue(taskId)}"`,
      { fields: 'id,task_id,client_updated_at' },
    );
    const id = record['id'];
    const listedTaskId = record['task_id'];
    if (typeof id !== 'string' || !id || typeof listedTaskId !== 'string' || !listedTaskId) {
      return { entry: null, fetchSucceeded: false };
    }
    const version = record['client_updated_at'];
    return {
      entry: { pbRecordId: id, clientUpdatedAt: typeof version === 'string' ? version : '' },
      fetchSucceeded: true,
    };
  } catch (error) {
    if (httpStatus(error) === 404) return { entry: null, fetchSucceeded: true };
    return { entry: null, fetchSucceeded: false };
  }
}

export async function createEncryptedTaskRecord(data: EncryptedTaskWriteData): Promise<string> {
  const rec = await getPocketBase().collection('encrypted_tasks').create(data);
  return rec.id;
}

export async function patchEncryptedTaskRecord(
  recordId: string,
  expectedVersion: string,
  data: EncryptedTaskWriteData,
): Promise<void> {
  await sendAuthed(`/api/gsd/encrypted-tasks/${encodeURIComponent(recordId)}`, {
    method: 'PATCH',
    body: { expected_version: expectedVersion, data },
  });
}

export async function deleteEncryptedTaskRecord(
  recordId: string,
  expectedVersion: string,
): Promise<void> {
  await sendAuthed(`/api/gsd/encrypted-tasks/${encodeURIComponent(recordId)}`, {
    method: 'DELETE',
    body: { expected_version: expectedVersion },
  });
}

export async function eraseAllRemoteEncryptedTasks(): Promise<void> {
  await sendAuthed('/api/gsd/e2ee/tasks', { method: 'DELETE', timeoutMs: BATCH_TIMEOUT_MS });
}
