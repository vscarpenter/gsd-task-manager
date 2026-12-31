/**
 * Background Sync Manager
 *
 * Handles automatic background synchronization with smart triggers.
 * Realtime SSE is owned by SyncProvider; this manager is only the periodic
 * safety net and event-triggered sync scheduler.
 */

import { getSyncCoordinator } from './sync-coordinator';
import { getSyncQueue } from './queue';
import { E2EE_TAB_ID, getRuntimeE2eeSnapshot, isRuntimeE2eePaused } from './e2ee-runtime';
import type { BackgroundSyncConfig } from './types';
import { createLogger } from '@/lib/logger';
import { SYNC_CONFIG } from '@/lib/constants/sync';

const logger = createLogger('SYNC_ENGINE');
const E2EE_BROADCAST_CHANNEL = 'gsd-e2ee-state';

type SyncTrigger = 'initial' | 'periodic' | 'debounced' | 'visibility' | 'online';

function shouldRefreshPausedVault(state: string, trigger: SyncTrigger): boolean {
    if (trigger === 'debounced') return false;
    if (document.hidden && trigger === 'periodic') return false;
    if (state === 'migrating' || state === 'rotating') return true;
    return state === 'locked' && trigger === 'visibility';
}

export class BackgroundSyncManager {
    private syncInterval: NodeJS.Timeout | null = null;
    private isActive = false;
    private debounceTimeout: NodeJS.Timeout | null = null;
    private lastSyncTimestamp = 0;
    private readonly MIN_SYNC_INTERVAL_MS = 15000;

    private visibilityChangeHandler: (() => void) | null = null;
    private onlineHandler: (() => void) | null = null;
    private e2eeBroadcastChannel: BroadcastChannel | null = null;
    private config: BackgroundSyncConfig | null = null;

    async start(config: BackgroundSyncConfig, _deviceId?: string): Promise<void> {
        if (this.isActive) {
            logger.warn('Background sync already running, stopping previous instance');
            this.stop();
        }

        this.config = config;
        this.isActive = true;

        logger.debug('Starting background sync', {
            enabled: config.enabled,
            intervalMinutes: config.intervalMinutes,
        });

        if (!config.enabled) {
            logger.debug('Auto-sync disabled in config, not starting');
            return;
        }

        this.startPeriodicSync(config.intervalMinutes);

        if (config.syncOnFocus) {
            this.setupVisibilityListener();
        }

        if (config.syncOnOnline) {
            this.setupOnlineListener();
        }

        this.setupE2eeBroadcastListener();

        setTimeout(() => {
            if (this.isActive) {
                this.performSyncIfNeeded('initial');
            }
        }, SYNC_CONFIG.INITIAL_SYNC_DELAY_MS);
    }

    stop(): void {
        if (!this.isActive) return;

        logger.debug('Stopping background sync');

        this.isActive = false;
        this.config = null;

        if (this.syncInterval) {
            clearInterval(this.syncInterval);
            this.syncInterval = null;
        }

        if (this.debounceTimeout) {
            clearTimeout(this.debounceTimeout);
            this.debounceTimeout = null;
        }

        if (this.visibilityChangeHandler) {
            document.removeEventListener('visibilitychange', this.visibilityChangeHandler);
            this.visibilityChangeHandler = null;
        }

        if (this.onlineHandler) {
            window.removeEventListener('online', this.onlineHandler);
            this.onlineHandler = null;
        }

        if (this.e2eeBroadcastChannel) {
            this.e2eeBroadcastChannel.close();
            this.e2eeBroadcastChannel = null;
        }

        logger.debug('Background sync stopped and cleaned up');
    }

    isRunning(): boolean {
        return this.isActive;
    }

    scheduleDebouncedSync(): void {
        if (!this.isActive || !this.config) return;

        if (this.debounceTimeout) {
            clearTimeout(this.debounceTimeout);
        }

        const delayMs = this.config.debounceAfterChangeMs;
        logger.debug('Scheduling debounced sync', { delayMs });

        this.debounceTimeout = setTimeout(() => {
            if (this.isActive) {
                this.performSyncIfNeeded('debounced');
            }
            this.debounceTimeout = null;
        }, delayMs);
    }

    private startPeriodicSync(intervalMinutes: number): void {
        const intervalMs = intervalMinutes * 60 * 1000;
        this.syncInterval = setInterval(() => {
            if (this.isActive) {
                this.performSyncIfNeeded('periodic');
            }
        }, intervalMs);
    }

    private setupVisibilityListener(): void {
        this.visibilityChangeHandler = () => {
            if (document.visibilityState === 'visible' && this.isActive) {
                logger.debug('Tab became visible, triggering sync');
                this.performSyncIfNeeded('visibility');
            }
        };
        document.addEventListener('visibilitychange', this.visibilityChangeHandler);
    }

    private setupOnlineListener(): void {
        this.onlineHandler = () => {
            if (this.isActive) {
                logger.debug('Network reconnected, triggering sync');
                this.performSyncIfNeeded('online');
            }
        };
        window.addEventListener('online', this.onlineHandler);
    }

    private setupE2eeBroadcastListener(): void {
        if (typeof BroadcastChannel === 'undefined') return;
        try {
            const channel = new BroadcastChannel(E2EE_BROADCAST_CHANNEL);
            channel.onmessage = (event: MessageEvent<{ type?: string; ownerId?: string | null; senderId?: string }>) => {
                if (!this.isActive || !event.data || typeof event.data.type !== 'string') return;
                if (event.data.senderId === E2EE_TAB_ID) return;
                void this.handleE2eeBroadcast({
                    type: event.data.type,
                    ownerId: event.data.ownerId ?? null,
                    senderId: event.data.senderId,
                });
            };
            this.e2eeBroadcastChannel = channel;
        } catch {
            // BroadcastChannel may be blocked in restricted origins.
        }
    }

    private async handleE2eeBroadcast(msg: { type: string; ownerId: string | null; senderId?: string }): Promise<void> {
        const wasPaused = isRuntimeE2eePaused();
        try {
            const { handleCrossTabE2eeBroadcast } = await import('./e2ee/state');
            await handleCrossTabE2eeBroadcast(msg);
            if (this.isActive && wasPaused && !isRuntimeE2eePaused()) {
                this.lastSyncTimestamp = Date.now();
                await getSyncCoordinator().requestSync('auto');
            }
        } catch (error) {
            logger.debug('Cross-tab E2EE broadcast refresh failed', {
                type: msg.type,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }

    private async refreshTransitioningVaultIfNeeded(trigger: SyncTrigger): Promise<void> {
        const snap = getRuntimeE2eeSnapshot();
        if (!snap.ownerId || !shouldRefreshPausedVault(snap.state, trigger)) return;
        const now = Date.now();
        if (now - this.lastSyncTimestamp < this.MIN_SYNC_INTERVAL_MS) return;
        try {
            const { evaluateVaultState } = await import('./e2ee/state');
            await evaluateVaultState(snap.ownerId);
            if (isRuntimeE2eePaused()) this.lastSyncTimestamp = now;
        } catch (error) {
            this.lastSyncTimestamp = now;
            logger.debug('Paused E2EE vault refresh failed', {
                trigger,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }

    private async performSyncIfNeeded(trigger: SyncTrigger): Promise<void> {
        if (!navigator.onLine) {
            logger.debug('Skipping sync: offline', { trigger });
            return;
        }

        if (isRuntimeE2eePaused()) {
            await this.refreshTransitioningVaultIfNeeded(trigger);
            if (isRuntimeE2eePaused()) {
                logger.debug('Skipping background sync: E2EE vault is paused or locked', { trigger });
                return;
            }
        }

        // Skip periodic/debounced syncs while the page is hidden (e.g. laptop lid closed).
        // The visibility-change handler will trigger a fresh sync when the page becomes
        // visible again, which is the right moment to reconnect after a sleep/wake cycle.
        if (document.hidden && (trigger === 'periodic' || trigger === 'debounced')) {
            logger.debug('Skipping sync: page hidden', { trigger });
            return;
        }

        const now = Date.now();
        if (now - this.lastSyncTimestamp < this.MIN_SYNC_INTERVAL_MS) {
            logger.debug('Skipping sync: too soon since last sync', { trigger });
            return;
        }

        try {
            const queue = getSyncQueue();
            const pendingCount = await queue.getPendingCount();

            logger.debug('Triggering background sync', { trigger, pendingCount });
            this.lastSyncTimestamp = now;

            const coordinator = getSyncCoordinator();
            await coordinator.requestSync('auto');
        } catch (error) {
            logger.error('Error during background sync', error instanceof Error ? error : undefined, { trigger });
        }
    }
}

let managerInstance: BackgroundSyncManager | null = null;

export function getBackgroundSyncManager(): BackgroundSyncManager {
    if (!managerInstance) {
        managerInstance = new BackgroundSyncManager();
    }
    return managerInstance;
}
