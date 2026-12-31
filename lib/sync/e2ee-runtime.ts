import type { E2EEClientState, E2EESnapshot } from './e2ee/types';

type RuntimeListener = () => void;

const INITIAL_RUNTIME_SNAPSHOT: E2EESnapshot = {
  state: 'plaintext',
  ownerId: null,
  accountMode: 'legacy_opt_in',
  enrollEnabled: false,
  vault: null,
  pin: null,
  keyVersion: null,
  inMemoryOnly: false,
};

let runtimeSnapshot: E2EESnapshot = INITIAL_RUNTIME_SNAPSHOT;
const listeners = new Set<RuntimeListener>();
let memoryClearHook: (() => void) | null = null;

export function registerMemoryClearHook(fn: () => void): void {
  memoryClearHook = fn;
}

export function getRuntimeE2eeSnapshot(): E2EESnapshot {
  return runtimeSnapshot;
}

export function updateRuntimeE2eeSnapshot(next: E2EESnapshot): void {
  runtimeSnapshot = next;
  for (const listener of listeners) listener();
}

export function subscribeRuntimeE2eeSnapshot(listener: RuntimeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearRuntimeE2eeSession(): void {
  memoryClearHook?.();
  updateRuntimeE2eeSnapshot(INITIAL_RUNTIME_SNAPSHOT);
}

export function isRuntimeE2eePaused(state: E2EEClientState = runtimeSnapshot.state): boolean {
  return state !== 'plaintext' && state !== 'active';
}

export function isRuntimeReplaceImportBlocked(state: E2EEClientState = runtimeSnapshot.state): boolean {
  return (
    state === 'locked' ||
    state === 'migrating' ||
    state === 'rotating' ||
    state === 'vault_missing' ||
    state === 'vault_changed' ||
    state === 'vault_rollback'
  );
}
