import type { E2EEClientState, E2EESnapshot } from './e2ee/types';

type RuntimeListener = () => void;

function createTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `tab-${Date.now()}`;
}

export const E2EE_TAB_ID = createTabId();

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
