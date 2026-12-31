/**
 * Sync-specific types for PocketBase backend
 *
 * The SDK stores the auth token and runs realtime. The app renews the token
 * itself (pb-auth.ts).
 */

import type { TaskRecord } from '@/lib/types';

// ============================================================================
// PocketBase sync configuration (stored in IndexedDB syncMetadata table)
// ============================================================================

export interface PBSyncConfig {
  key: 'sync_config';
  enabled: boolean;
  userId: string | null;
  deviceId: string;
  deviceName: string;
  email: string | null;
  provider: string | null;
  lastSyncAt: string | null;
  /** Provenance-safe client_updated_at cursor introduced after the server-cursor rollback. */
  lastClientUpdatedAt?: string | null;
  /** Server-stamped `updated` cursor for `encrypted_tasks` (space-separated UTC). */
  lastEncryptedUpdatedAt?: string | null;
  /**
   * The pull contract the cursor was written under (SYNC_CONFIG.PULL_CURSOR_VERSION).
   * Anything older forces one full pull that merges same-version records.
   */
  pullCursorVersion?: number;
  /**
   * Deprecated server timestamp cursor. Retained only so migration can detect
   * and clear it; it must never be reused as a client_updated_at cursor.
   */
  lastServerUpdatedAt?: string | null;
  /** ISO timestamp of the last successful sync operation (for UI display) */
  lastSuccessfulSyncAt: string | null;
  consecutiveFailures: number;
  lastFailureAt: number | null;
  lastFailureReason: string | null;
  nextRetryAt: number | null;
  autoSyncEnabled?: boolean;
  autoSyncIntervalMinutes?: number;
  /**
   * The PocketBase user whose tasks are currently present in local IndexedDB.
   * Preserved across logout so a later login cannot silently replay one user's
   * local tasks into a different cloud account.
   */
  localTaskOwnerUserId?: string | null;
}

export interface BackgroundSyncConfig {
  enabled: boolean;
  intervalMinutes: number;
  syncOnFocus: boolean;
  syncOnOnline: boolean;
  debounceAfterChangeMs: number;
}

export type SyncQueueItemStatus = 'pending' | 'failed';

export interface SyncQueueItem {
  id: string;
  taskId: string;
  operation: 'create' | 'update' | 'delete';
  timestamp: number;
  /** Insertion order among rows that share a millisecond timestamp. */
  seq?: number;
  retryCount: number;
  payload: TaskRecord | null;
  /** Lifecycle status. Items hitting MAX_RETRIES transition to 'failed' instead
   *  of being deleted, so unsynced edits are preserved for diagnosis/recovery. */
  status?: SyncQueueItemStatus;
  /** Last error message captured during a failed push attempt (truncated). */
  lastError?: string;
  /** ms since epoch of the most recent attempt. */
  lastAttemptAt?: number;
  /** ms since epoch when the item transitioned to 'failed'. */
  failedAt?: number;
}

/** One remote record's identity and version, from a listing or a single lookup. */
export interface RemoteTaskIndexEntry {
  pbRecordId: string;
  clientUpdatedAt: string;
}

/**
 * Task ids whose delete never reached the server, kept for resurrect on sight
 * (tasks/spec-resurrect-on-sight.md). Device-local; never synced.
 */
export interface ResurrectOnSightRecord {
  key: 'resurrect_on_sight';
  taskIds: string[];
}

export interface DeviceInfo {
  key: 'device_info';
  deviceId: string;
  deviceName: string;
  createdAt: string;
}

/** Per-account non-extractable DEK handle persisted locally in IndexedDB (Dexie v19). */
export interface EncryptionKeyRecord {
  ownerId: string;
  vaultId: string;
  vaultUuid: string;
  keyVersion: number;
  dekKey: CryptoKey;
  updatedAt: string;
}

/** Locally pinned TOFU vault metadata; survives sign-out, cleared on reset/vault-reset. */
export interface E2EEPinRecord {
  key: 'e2ee_pin';
  ownerId: string;
  vaultId: string;
  vaultUuid: string;
  minKeyVersion: number;
  minVaultVersion: number;
  minPassphraseVersion: number;
  minRecoveryVersion: number;
}

export type SyncMetadataRow = PBSyncConfig | DeviceInfo | ResurrectOnSightRecord | E2EEPinRecord;

export interface PBSyncResult {
  /**
   * 'cancelled' means the sync's session ended (sign-out, reset, or another
   * account) before it finished. Like 'already_running', it is neither success nor error.
   */
  status: 'success' | 'error' | 'partial' | 'already_running' | 'cancelled';
  pushedCount?: number;
  pulledCount?: number;
  failedCount?: number;
  /** Fetched remote records the pull could not apply. Absent or 0 means the pull was whole. */
  skippedCount?: number;
  error?: string;
}

// ============================================================================
// Legacy type aliases for backward compatibility during migration
// Re-export these so files that import the old names still compile.
// These will be removed once all consumers are updated.
// ============================================================================

/** @deprecated Use PBSyncConfig instead */
export type SyncConfig = PBSyncConfig;

/** @deprecated Use PBSyncResult instead */
export type SyncResult = PBSyncResult;
