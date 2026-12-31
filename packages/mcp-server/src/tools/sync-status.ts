import { confirmUsersPrincipal, getPocketBase, requireUsersPrincipal } from '../pocketbase-client.js';
import type { GsdConfig, SyncStatus, TaskStats, PBTask } from '../types.js';
import { createMcpLogger } from '../utils/logger.js';
import { fetchMcpVaultStatus, resolveAccountEncryption } from '../e2ee/vault.js';
import { decryptWireToPBTask, type EncryptedPBTaskRecord } from '../e2ee/wire.js';

const logger = createMcpLogger('SYNC_STATUS');

export async function getSyncStatus(config: GsdConfig): Promise<SyncStatus> {
  try {
    const { pb } = await requireUsersPrincipal(config);
    await pb.health.check();
    const vaultStatus = await fetchMcpVaultStatus(config);
    if (vaultStatus.hasVault && vaultStatus.vault) {
      const encryptedCount = await pb.collection('encrypted_tasks').getList<EncryptedPBTaskRecord>(1, 1);
      if (encryptedCount.totalItems === 0) await confirmUsersPrincipal(config);
      return {
        healthy: true,
        taskCount: encryptedCount.totalItems,
        lastSyncAt: null,
        encrypted: true,
      };
    }

    const taskCount = await pb.collection('tasks').getList<PBTask>(1, 1);
    // A refused token reads as a guest, who counts no tasks either.
    if (taskCount.totalItems === 0) await confirmUsersPrincipal(config);

    return {
      healthy: true,
      taskCount: taskCount.totalItems,
      lastSyncAt: null, // PB doesn't have a "last sync" concept — it's always live
    };
  } catch (error) {
    logger.error('Health check failed', error instanceof Error ? error : new Error(String(error)));
    return {
      healthy: false,
      taskCount: 0,
      lastSyncAt: null,
    };
  }
}

async function fetchTaskStatsRecords(config: GsdConfig): Promise<PBTask[]> {
  const pb = getPocketBase(config);
  const enc = await resolveAccountEncryption(config);
  if (enc.mode === 'e2ee') {
    const encrypted = await pb.collection('encrypted_tasks').getFullList<EncryptedPBTaskRecord>();
    if (encrypted.length === 0) await confirmUsersPrincipal(config);
    return encrypted.map((wire) => decryptWireToPBTask(wire, enc.dekBytes));
  }
  const records = await pb.collection('tasks').getFullList<PBTask>({
    fields: 'task_id,completed,saved_at,client_created_at,client_updated_at',
  });
  // A refused token reads as a guest, whose listing is empty too.
  if (records.length === 0) await confirmUsersPrincipal(config);
  return records;
}

export async function getTaskStats(config: GsdConfig): Promise<TaskStats> {
  try {
    const records = await fetchTaskStatsRecords(config);
    // Saved items live outside the matrix, so every other read tool leaves them out too.
    const allTasks = records.filter(t => !t.saved_at);
    const activeTasks = allTasks.filter(t => !t.completed);
    const completedTasks = allTasks.filter(t => t.completed);
    const dates = allTasks
      .map(t => t.client_updated_at || t.updated)
      .filter((d): d is string => Boolean(d))
      .sort((a, b) => a.localeCompare(b));

    return {
      totalTasks: allTasks.length,
      activeTasks: activeTasks.length,
      completedTasks: completedTasks.length,
      lastUpdated: dates.length > 0 ? dates[dates.length - 1] : null,
      oldestTask: dates.length > 0 ? dates[0] : null,
      newestTask: dates.length > 0 ? dates[dates.length - 1] : null,
    };
  } catch (error) {
    logger.error('Failed to get task stats', error instanceof Error ? error : new Error(String(error)));
    return {
      totalTasks: null,
      activeTasks: null,
      completedTasks: null,
      lastUpdated: null,
      oldestTask: null,
      newestTask: null,
    };
  }
}
