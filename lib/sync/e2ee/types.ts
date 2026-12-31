import type { E2EEPinRecord } from '../types';
import type { NonExtractableDekHandle, Pbkdf2Params } from './constants';

export type VaultState = 'migrating' | 'active' | 'rotating';

export type KdfAlgorithm = 'pbkdf2-sha256';

export type E2EEAccountMode =
  | 'e2ee'
  | 'e2ee_required'
  | 'new_e2ee_default'
  | 'legacy_opt_in';

export interface VaultRecord {
  id: string;
  user: string;
  vault_uuid: string;
  state: VaultState;
  vault_version: number;
  key_version: number;
  passphrase_version: number;
  recovery_version: number;
  kdf: KdfAlgorithm;
  kdf_params: Pbkdf2Params;
  kdf_salt: string;
  recovery_salt: string;
  vault_auth_salt: string;
  wrapped_dek_passphrase: string;
  wrapped_dek_recovery: string;
  vault_auth_hash: string;
  migration_device_id?: string;
  migration_leased_until?: string;
  migrated_at?: string;
  pending_key_version?: number;
  pending_passphrase_version?: number;
  pending_recovery_version?: number;
  pending_kdf?: KdfAlgorithm;
  pending_kdf_params?: Pbkdf2Params;
  pending_kdf_salt?: string;
  pending_recovery_salt?: string;
  pending_vault_auth_salt?: string;
  pending_wrapped_dek_passphrase?: string;
  pending_wrapped_dek_recovery?: string;
  pending_vault_auth_hash?: string;
  rotation_device_id?: string;
  rotation_leased_until?: string;
}

export interface VaultStatusResponse {
  hasVault: boolean;
  enrollEnabled: boolean;
  accountMode: E2EEAccountMode;
  vault: VaultRecord | null;
}

export type E2EEClientState =
  | 'plaintext'
  | 'new_e2ee_default'
  | 'e2ee_required'
  | 'locked'
  | 'migrating'
  | 'rotating'
  | 'active'
  | 'vault_missing'
  | 'vault_changed'
  | 'vault_rollback';

export interface E2EESnapshot {
  state: E2EEClientState;
  ownerId: string | null;
  accountMode: E2EEAccountMode;
  enrollEnabled: boolean;
  vault: VaultRecord | null;
  pin: E2EEPinRecord | null;
  keyVersion: number | null;
  inMemoryOnly: boolean;
}

export interface EncryptedTaskWireRecord {
  id: string;
  owner: string;
  task_id: string;
  client_updated_at: string;
  device_id: string;
  enc_version: number;
  key_version: number;
  ciphertext: string;
  created?: string;
  updated?: string;
}

export interface MigrationProgress {
  phase: 'preflight' | 'creating_vault' | 'uploading' | 'finalizing' | 'done';
  completed: number;
  total: number;
}

export interface RotationProgress {
  phase: 'preflight' | 'starting' | 'staging' | 'finalizing' | 'revoking' | 'done';
  completed: number;
  total: number;
}

export interface ActiveDekHandle {
  ownerId: string;
  vaultId: string;
  vaultUuid: string;
  keyVersion: number;
  dek: NonExtractableDekHandle;
  inMemoryOnly: boolean;
}
