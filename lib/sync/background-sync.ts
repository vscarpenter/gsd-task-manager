/**
 * Background Sync Manager
 *
 * Handles automatic background synchronization with smart triggers.
 * Realtime SSE is owned by SyncProvider; this manager is only the periodic
 * safety net and event-triggered sync scheduler.
 */

import { getSyncCoordinator } from './sync-coordinator';
import { getSyncQueue } from './queue';
import { getRuntimeE2eeSnapshot, isRuntimeE2eePaused } from './e2ee-runtime';
import type { BackgroundSyncConfig } from './types';
import { createLogger } from '@/lib/logger';
import { SYNC_CONFIG } from '@/lib/constants/sync';

const logger = createLogger('SYNC_ENGINE');

export class BackgroundSyncManager {
    private syncInterval: NodeJS.Timeout | null = null;
    private isActive = false;
    private debounceTimeout: NodeJS.Timeout | null = null;
    private lastSyncTimestamp = 0;
    private readonly MIN_SYNC_INTERVAL_MS = 15000;

    private visibilityChangeHandler: (() => void) | null = null;
    private onlineHandler: (() => void) | null = null;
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

    private async refreshTransitioningVaultIfNeeded(
        trigger: 'initial' | 'periodic' | 'debounced' | 'visibility' | 'online'
    ): Promise<void> {
        if (trigger === 'debounced' || (document.hidden && trigger === 'periodic')) return;
        const snap = getRuntimeE2eeSnapshot();
        if (!snap.ownerId || (snap.state !== 'migrating' && snap.state !== 'rotating')) return;
        const now = Date.now();
        if (now - this.lastSyncTimestamp < this.MIN_SYNC_INTERVAL_MS) return;
        this.lastSyncTimestamp = now;
        try {
            const { evaluateVaultState } = await import('./e2ee/state');
            await evaluateVaultState(snap.ownerId);
        } catch (error) {
            logger.debug('Paused E2EE vault refresh failed', {
                trigger,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }

    private async performSyncIfNeeded(
        trigger: 'initial' | 'periodic' | 'debounced' | 'visibility' | 'online'
    ): Promise<void> {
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
