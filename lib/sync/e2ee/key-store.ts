import { getDb } from '@/lib/db';
import { createLogger } from '@/lib/logger';
import { E2EE_TAB_ID } from '../e2ee-runtime';
import type { E2EEPinRecord, EncryptionKeyRecord } from '../types';
import type { NonExtractableDekHandle } from './constants';
import type { ActiveDekHandle, VaultRecord } from './types';

const logger = createLogger('SYNC_ENGINE');

const BROADCAST_CHANNEL_NAME = 'gsd-e2ee-state';
const LOCK_NAME_PREFIX = 'gsd-e2ee-sync:';

/** RAM-only fallback when Safari Private Browsing throws DataCloneError on CryptoKey put(). */
const memoryKeyCache = new Map<string, ActiveDekHandle>();

/** In-tab fallback serialization queue when `navigator.locks` is absent. */
const inTabLocks = new Map<string, Promise<unknown>>();

export type E2EEPinCheckResult =
  | { ok: true }
  | { ok: false; reason: 'vault_missing' | 'vault_changed' | 'vault_rollback' };

export async function readE2eePin(ownerId: string): Promise<E2EEPinRecord | null> {
  const row = await getDb().syncMetadata.get('e2ee_pin');
  if (!row || row.key !== 'e2ee_pin') return null;
  return row.ownerId === ownerId ? row : null;
}

export async function writeE2eePin(ownerId: string, vault: VaultRecord): Promise<E2EEPinRecord> {
  const existing = await readE2eePin(ownerId);
  const sameVault = existing && existing.vaultUuid === vault.vault_uuid;
  const next: E2EEPinRecord = {
    key: 'e2ee_pin',
    ownerId,
    vaultId: vault.id,
    vaultUuid: vault.vault_uuid,
    minKeyVersion: sameVault ? Math.max(existing.minKeyVersion, vault.key_version) : vault.key_version,
    minVaultVersion: sameVault ? Math.max(existing.minVaultVersion, vault.vault_version) : vault.vault_version,
    minPassphraseVersion: sameVault
      ? Math.max(existing.minPassphraseVersion, vault.passphrase_version)
      : vault.passphrase_version,
    minRecoveryVersion: sameVault
      ? Math.max(existing.minRecoveryVersion, vault.recovery_version)
      : vault.recovery_version,
  };
  await getDb().syncMetadata.put(next);
  return next;
}

export async function clearE2eePin(): Promise<void> {
  await getDb().syncMetadata.delete('e2ee_pin');
}

export function verifyVaultAgainstPin(
  pin: E2EEPinRecord | null,
  vault: VaultRecord | null,
): E2EEPinCheckResult {
  if (!pin) return { ok: true };
  if (!vault) return { ok: false, reason: 'vault_missing' };
  if (vault.vault_uuid !== pin.vaultUuid) return { ok: false, reason: 'vault_changed' };
  const rolledBack =
    vault.key_version < pin.minKeyVersion ||
    vault.vault_version < pin.minVaultVersion ||
    vault.passphrase_version < pin.minPassphraseVersion ||
    vault.recovery_version < pin.minRecoveryVersion;
  return rolledBack ? { ok: false, reason: 'vault_rollback' } : { ok: true };
}

export async function storeLocalDek(
  ownerId: string,
  vault: VaultRecord,
  dek: NonExtractableDekHandle,
): Promise<ActiveDekHandle> {
  const record: EncryptionKeyRecord = {
    ownerId,
    vaultId: vault.id,
    vaultUuid: vault.vault_uuid,
    keyVersion: vault.key_version,
    dekKey: dek.key,
    updatedAt: new Date().toISOString(),
  };

  let inMemoryOnly = false;
  try {
    const table = getDb().encryptionKeys;
    if (table) await table.put(record);
    else inMemoryOnly = true;
  } catch (error) {
    inMemoryOnly = true;
    logger.warn('IndexedDB CryptoKey storage unavailable; using session-only memory key', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
  }

  const handle: ActiveDekHandle = {
    ownerId,
    vaultId: vault.id,
    vaultUuid: vault.vault_uuid,
    keyVersion: vault.key_version,
    dek,
    inMemoryOnly,
  };
  memoryKeyCache.set(ownerId, handle);
  return handle;
}

export async function loadLocalDek(ownerId: string): Promise<ActiveDekHandle | null> {
  const cached = memoryKeyCache.get(ownerId);
  if (cached) return cached;

  try {
    const table = getDb().encryptionKeys;
    if (!table) return null;
    const row = await table.get(ownerId);
    if (!row || !row.dekKey) return null;
    const handle: ActiveDekHandle = {
      ownerId: row.ownerId,
      vaultId: row.vaultId,
      vaultUuid: row.vaultUuid,
      keyVersion: row.keyVersion,
      dek: { kind: 'hkdf', key: row.dekKey },
      inMemoryOnly: false,
    };
    memoryKeyCache.set(ownerId, handle);
    return handle;
  } catch {
    return null;
  }
}

export async function clearLocalDek(ownerId?: string): Promise<void> {
  if (ownerId) memoryKeyCache.delete(ownerId);
  else memoryKeyCache.clear();
  try {
    const table = getDb().encryptionKeys;
    if (!table) return;
    if (ownerId) await table.delete(ownerId);
    else await table.clear();
  } catch {
    // Ignore storage cleanup errors when table is absent in unit mocks.
  }
}

export function clearMemoryDekCache(): void {
  memoryKeyCache.clear();
}

export interface E2EEBroadcastMessage {
  type: 'state_changed' | 'unlocked' | 'locked' | 'vault_changed';
  ownerId: string | null;
  senderId?: string;
  timestamp: number;
}

export function broadcastE2eeEvent(message: Omit<E2EEBroadcastMessage, 'timestamp' | 'senderId'>): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.postMessage({
      ...message,
      senderId: E2EE_TAB_ID,
      timestamp: Date.now(),
    } satisfies E2EEBroadcastMessage);
    channel.close();
  } catch {
    // BroadcastChannel may be blocked in restricted origins.
  }
}

export function listenE2eeBroadcast(onMessage: (msg: E2EEBroadcastMessage) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  try {
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<E2EEBroadcastMessage>) => {
      if (!event.data || typeof event.data.type !== 'string') return;
      if (event.data.senderId === E2EE_TAB_ID) return;
      onMessage(event.data);
    };
    return () => {
      channel.close();
    };
  } catch {
    return () => undefined;
  }
}

export async function withE2eeLock<T>(ownerId: string, work: () => Promise<T>): Promise<T> {
  const lockName = `${LOCK_NAME_PREFIX}${ownerId}`;
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  if (nav && 'locks' in nav && nav.locks && typeof nav.locks.request === 'function') {
    return nav.locks.request(lockName, async () => work());
  }
  const previous = inTabLocks.get(lockName) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.catch(() => undefined).then(() => gate);
  inTabLocks.set(lockName, chained);
  await previous.catch(() => undefined);
  try {
    return await work();
  } finally {
    release();
    if (inTabLocks.get(lockName) === chained) inTabLocks.delete(lockName);
  }
}
