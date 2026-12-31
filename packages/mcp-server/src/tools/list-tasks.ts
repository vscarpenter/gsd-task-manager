import { confirmUsersPrincipal, getPocketBase } from '../pocketbase-client.js';
import {
  getTaskCache,
  taskCacheNamespace,
} from '../cache.js';
import { createMcpLogger } from '../utils/logger.js';
import type {
  GsdConfig,
  Task,
  TaskFilters,
  PBTask,
} from '../types.js';
import { pbTaskToTask } from '../types.js';
import { normalizeTag } from '../text/tags.js';
import { McpE2eeError } from '../e2ee/crypto.js';
import { resolveAccountEncryption, type AccountEncryptionMode } from '../e2ee/vault.js';
import { decryptWireToPBTask, type EncryptedPBTaskRecord } from '../e2ee/wire.js';

const logger = createMcpLogger('LIST_TASKS');

function cacheNamespaceForMode(config: GsdConfig, enc: AccountEncryptionMode): string {
  if (enc.mode === 'plaintext') return taskCacheNamespace(config);
  return taskCacheNamespace(
    config,
    `${enc.vault.vault_uuid}:${enc.vault.key_version}:${enc.dekFingerprint}`
  );
}

/**
 * List all tasks from PocketBase
 * Uses in-memory cache to reduce API calls
 */
export async function listTasks(
  config: GsdConfig,
  filters?: TaskFilters
): Promise<Task[]> {
  const cache = getTaskCache();
  // Capture generation synchronously before any await so an invalidation
  // triggered while this read is in flight discards the stale snapshot.
  const generation = cache.generation;
  const enc = await resolveAccountEncryption(config);
  const namespace = cacheNamespaceForMode(config, enc);
  const cached = cache.getTaskList(namespace);
  if (cached) return applyTaskFilters(cached, filters);

  const tasks = await fetchTasks(config, enc);

  // A write may have invalidated this snapshot while the read was in flight.
  if (cache.generation === generation) {
    cache.setTaskList(namespace, tasks);
  }

  return applyTaskFilters(tasks, filters);
}

/** Fetch directly from PocketBase, bypassing the read cache for write preflights. */
export async function listTasksFresh(config: GsdConfig): Promise<Task[]> {
  const enc = await resolveAccountEncryption(config);
  return fetchTasks(config, enc);
}

async function fetchTasks(config: GsdConfig, enc: AccountEncryptionMode): Promise<Task[]> {
  const records = await fetchTaskRecords(config, enc);
  // A refused token reads as a guest, whose listing is empty too.
  if (records.length === 0) await confirmUsersPrincipal(config);

  return records.map((record) => {
    try {
      return pbTaskToTask(record);
    } catch (error) {
      logger.error(
        `Failed to map task ${record.id}`,
        error instanceof Error ? error : new Error(String(error))
      );
      return null;
    }
  }).filter((task): task is Task => task !== null);
}

async function fetchTaskRecords(config: GsdConfig, enc: AccountEncryptionMode): Promise<PBTask[]> {
  const pb = getPocketBase(config);

  try {
    if (enc.mode === 'e2ee') {
      const encrypted = await pb.collection('encrypted_tasks').getFullList<EncryptedPBTaskRecord>({
        sort: '-client_updated_at',
      });
      // Fail closed: never silently drop undecryptable encrypted rows.
      return encrypted.map((wire) => decryptWireToPBTask(wire, enc.dekBytes));
    }

    return await pb.collection('tasks').getFullList<PBTask>({
      sort: '-client_updated_at',
    });
  } catch (error) {
    if (error instanceof McpE2eeError) throw error;
    const safeError = new Error(
      `Failed to fetch tasks from PocketBase\n\n` +
        `Please check:\n` +
        `  1. Your internet connection\n` +
        `  2. GSD_POCKETBASE_URL is correct\n` +
        `  3. Your auth token is valid\n\n` +
        `Run: gsd-mcp-server --validate`
    );
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === 'number') Object.assign(safeError, { status });
    throw safeError;
  }
}

/** Stored tags may predate normalization, so compare their normalized form. */
function matchesAnyTag(stored: string[], wanted: string[]): boolean {
  const normalized = new Set(stored.map(normalizeTag));
  return wanted.some((tag) => normalized.has(tag));
}

function applyTaskFilters(
  tasks: Task[],
  filters?: TaskFilters
): Task[] {
  const active = tasks.filter((task) => !task.savedAt);
  if (!filters) return active;

  return active.filter((task) => {
    if (filters.quadrant && task.quadrant !== filters.quadrant) {
      return false;
    }

    if (filters.completed !== undefined && task.completed !== filters.completed) {
      return false;
    }

    if (
      filters.tags &&
      filters.tags.length > 0 &&
      !matchesAnyTag(task.tags, filters.tags)
    ) {
      return false;
    }

    return true;
  });
}
