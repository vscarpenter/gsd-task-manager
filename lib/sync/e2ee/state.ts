import { createLogger } from '@/lib/logger';
import { getPocketBase } from '../pocketbase-client';
import { SessionRejectedError } from '../pb-sync-helpers';
import { E2EE_TAB_ID, registerMemoryClearHook, updateRuntimeE2eeSnapshot } from '../e2ee-runtime';
import { validateKdfParams } from './crypto';
import {
  broadcastE2eeEvent,
  clearLocalDek,
  clearMemoryDekCache,
  listenE2eeBroadcast,
  loadLocalDek,
  readE2eePin,
  verifyVaultAgainstPin,
  writeE2eePin,
} from './key-store';
import { fetchVaultStatus } from './vault-api';
import type {
  ActiveDekHandle,
  E2EEClientState,
  E2EESnapshot,
  VaultRecord,
  VaultStatusResponse,
} from './types';

const logger = createLogger('SYNC_ENGINE');

const INITIAL_SNAPSHOT: E2EESnapshot = {
  state: 'plaintext',
  ownerId: null,
  accountMode: 'legacy_opt_in',
  enrollEnabled: false,
  vault: null,
  pin: null,
  keyVersion: null,
  inMemoryOnly: false,
};

let currentSnapshot: E2EESnapshot = INITIAL_SNAPSHOT;
const listeners = new Set<() => void>();
let stopBroadcast: (() => void) | null = null;

registerMemoryClearHook(clearMemoryDekCache);

function publishSnapshot(next: E2EESnapshot): E2EESnapshot {
  currentSnapshot = next;
  updateRuntimeE2eeSnapshot(next);
  for (const listener of listeners) listener();
  return next;
}

export function getE2eeSnapshot(): E2EESnapshot {
  return currentSnapshot;
}

export async function handleCrossTabE2eeBroadcast(
  msg: { type: string; ownerId: string | null; senderId?: string },
): Promise<EvaluatedVaultState | null> {
  if (msg.senderId && msg.senderId === E2EE_TAB_ID) return null;
  const ownerId = msg.ownerId ?? currentSnapshot.ownerId;
  clearMemoryDekCache();
  if (!ownerId) {
    for (const cb of listeners) cb();
    return null;
  }
  try {
    return await evaluateVaultState(ownerId);
  } catch {
    for (const cb of listeners) cb();
    return null;
  }
}

export function subscribeE2eeState(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopBroadcast) {
    stopBroadcast = listenE2eeBroadcast((msg) => {
      void handleCrossTabE2eeBroadcast(msg);
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && stopBroadcast) {
      stopBroadcast();
      stopBroadcast = null;
    }
  };
}

export function resetE2eeState(): void {
  publishSnapshot(INITIAL_SNAPSHOT);
}

export function isSyncPausedForE2eeState(state: E2EEClientState): boolean {
  return state !== 'plaintext' && state !== 'active';
}

export function isReplaceImportBlockedForState(state: E2EEClientState): boolean {
  return (
    state === 'locked' ||
    state === 'migrating' ||
    state === 'rotating' ||
    state === 'vault_missing' ||
    state === 'vault_changed' ||
    state === 'vault_rollback'
  );
}

function isVaultKdfValid(vault: VaultRecord): boolean {
  try {
    validateKdfParams(vault.kdf, vault.kdf_params);
    return vault.kdf_salt.length === 43 && vault.wrapped_dek_passphrase.length === 80;
  } catch {
    return false;
  }
}

function hasMatchingDek(dek: ActiveDekHandle | null, vault: VaultRecord): dek is ActiveDekHandle {
  return Boolean(
    dek &&
    dek.vaultUuid === vault.vault_uuid &&
    dek.keyVersion === vault.key_version,
  );
}

function stateWhenNoVault(status: VaultStatusResponse): E2EEClientState {
  if (status.accountMode === 'e2ee_required') return 'e2ee_required';
  if (status.accountMode === 'new_e2ee_default') return 'new_e2ee_default';
  return 'plaintext';
}

function snapshotForVaultError(
  state: E2EEClientState,
  ownerId: string,
  status: VaultStatusResponse,
  pin: E2EESnapshot['pin'],
): E2EESnapshot {
  return {
    state,
    ownerId,
    accountMode: status.accountMode,
    enrollEnabled: status.enrollEnabled,
    vault: status.vault,
    pin,
    keyVersion: null,
    inMemoryOnly: false,
  };
}

function classifyPresentVaultState(vault: VaultRecord, dekMatches: boolean): E2EEClientState {
  if (vault.state === 'rotating') return 'rotating';
  if (!dekMatches) return 'locked';
  return vault.state === 'migrating' ? 'migrating' : 'active';
}

async function resolveVaultPresentState(
  ownerId: string,
  status: VaultStatusResponse,
  vault: VaultRecord,
): Promise<{ snapshot: E2EESnapshot; dek: ActiveDekHandle | null }> {
  if (!isVaultKdfValid(vault)) {
    logger.warn('Vault failed KDF parameter bounds check; refusing to unlock');
    const pin = await readE2eePin(ownerId);
    return {
      snapshot: { ...snapshotForVaultError('vault_rollback', ownerId, status, pin), keyVersion: vault.key_version },
      dek: null,
    };
  }
  const dek = await loadLocalDek(ownerId);
  const dekMatches = hasMatchingDek(dek, vault);
  const pin = await writeE2eePin(ownerId, vault);
  return {
    snapshot: {
      state: classifyPresentVaultState(vault, dekMatches),
      ownerId,
      accountMode: status.accountMode,
      enrollEnabled: status.enrollEnabled,
      vault,
      pin,
      keyVersion: dekMatches ? dek.keyVersion : null,
      inMemoryOnly: dekMatches ? dek.inMemoryOnly : false,
    },
    dek: dekMatches ? dek : null,
  };
}

async function fetchStatusOrClearOn401(
  ownerId: string,
  pin: E2EESnapshot['pin'],
): Promise<VaultStatusResponse> {
  try {
    return await fetchVaultStatus();
  } catch (error) {
    if (error instanceof SessionRejectedError) {
      await clearLocalDek(ownerId);
      broadcastE2eeEvent({ type: 'locked', ownerId });
      publishSnapshot({ ...INITIAL_SNAPSHOT, state: pin ? 'locked' : 'plaintext', ownerId, pin });
    }
    throw error;
  }
}

export interface EvaluatedVaultState {
  snapshot: E2EESnapshot;
  dek: ActiveDekHandle | null;
}

export async function evaluateVaultState(ownerId: string): Promise<EvaluatedVaultState> {
  const pin = await readE2eePin(ownerId);
  if (!getPocketBase()?.authStore?.token) {
    const state: E2EEClientState = pin ? 'locked' : 'plaintext';
    return { snapshot: publishSnapshot({ ...INITIAL_SNAPSHOT, state, ownerId, pin }), dek: null };
  }
  const status = await fetchStatusOrClearOn401(ownerId, pin);
  const pinCheck = verifyVaultAgainstPin(pin, status.vault);
  if (!pinCheck.ok) {
    return { snapshot: publishSnapshot(snapshotForVaultError(pinCheck.reason, ownerId, status, pin)), dek: null };
  }
  if (!status.hasVault || !status.vault) {
    const next = snapshotForVaultError(stateWhenNoVault(status), ownerId, status, pin);
    return { snapshot: publishSnapshot(next), dek: null };
  }
  const resolved = await resolveVaultPresentState(ownerId, status, status.vault);
  publishSnapshot(resolved.snapshot);
  return resolved;
}

export function setE2eeSnapshot(next: E2EESnapshot, broadcastType?: 'state_changed' | 'unlocked' | 'locked' | 'vault_changed'): void {
  publishSnapshot(next);
  if (broadcastType) {
    broadcastE2eeEvent({ type: broadcastType, ownerId: next.ownerId });
  }
}
