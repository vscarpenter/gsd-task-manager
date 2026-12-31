import { createHash } from 'node:crypto';
import type { GsdConfig, Task } from './types.js';

export interface CacheConfig {
  /** Time-to-live in milliseconds (default: 30 seconds) */
  ttlMs: number;
  /** Maximum number of entries (default: 1000) */
  maxEntries: number;
}

export const DEFAULT_CACHE_CONFIG: CacheConfig = {
  ttlMs: 30000, // 30 seconds
  maxEntries: 1000,
};

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

class TTLCache<T> {
  private cache = new Map<string, CacheEntry<T>>();
  private config: CacheConfig;

  constructor(config: CacheConfig = DEFAULT_CACHE_CONFIG) {
    this.config = config;
  }

  get(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }

    return entry.data;
  }

  set(key: string, data: T): void {
    if (this.cache.size >= this.config.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }

    this.cache.set(key, {
      data,
      expiresAt: Date.now() + this.config.ttlMs,
    });
  }

  delete(key: string): void {
    this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
  }

  getStats(): { size: number; maxEntries: number; ttlMs: number } {
    return {
      size: this.cache.size,
      maxEntries: this.config.maxEntries,
      ttlMs: this.config.ttlMs,
    };
  }
}

/**
 * Task-specific cache manager
 * Handles task list caching with automatic invalidation
 */
class TaskCacheManager {
  private taskListCache: TTLCache<Task[]>;
  private singleTaskCache: TTLCache<Task>;
  private hitCount = 0;
  private missCount = 0;
  private cacheGeneration = 0;

  constructor(config: CacheConfig = DEFAULT_CACHE_CONFIG) {
    this.taskListCache = new TTLCache<Task[]>(config);
    this.singleTaskCache = new TTLCache<Task>(config);
  }

  get generation(): number {
    return this.cacheGeneration;
  }

  private singleTaskKey(namespace: string, taskId: string): string {
    if (!namespace) throw new Error('A principal cache namespace is required');
    return `${namespace}|${taskId}`;
  }

  getTaskList(namespace: string): Task[] | null {
    const result = this.taskListCache.get(namespace);
    if (result) {
      this.hitCount++;
    } else {
      this.missCount++;
    }
    return result;
  }

  setTaskList(namespace: string, tasks: Task[]): void {
    this.taskListCache.set(namespace, tasks);

    tasks.forEach((task) => {
      this.singleTaskCache.set(this.singleTaskKey(namespace, task.id), task);
    });
  }

  getTask(taskId: string, namespace: string): Task | null {
    const result = this.singleTaskCache.get(this.singleTaskKey(namespace, taskId));
    if (result) {
      this.hitCount++;
    } else {
      this.missCount++;
    }
    return result;
  }

  setTask(task: Task, namespace: string): void {
    this.singleTaskCache.set(this.singleTaskKey(namespace, task.id), task);
  }

  /**
   * Invalidate all caches (called after write operations)
   */
  invalidate(): void {
    this.cacheGeneration++;
    this.taskListCache.clear();
    this.singleTaskCache.clear();
  }

  invalidateTask(taskId: string, namespace: string): void {
    this.cacheGeneration++;
    this.singleTaskCache.delete(this.singleTaskKey(namespace, taskId));
    // Also clear list cache since it may contain this task
    this.taskListCache.clear();
  }

  getStats(): {
    taskListCache: { size: number; maxEntries: number; ttlMs: number };
    singleTaskCache: { size: number; maxEntries: number; ttlMs: number };
    hitRate: number;
    hits: number;
    misses: number;
  } {
    const total = this.hitCount + this.missCount;
    return {
      taskListCache: this.taskListCache.getStats(),
      singleTaskCache: this.singleTaskCache.getStats(),
      hitRate: total > 0 ? this.hitCount / total : 0,
      hits: this.hitCount,
      misses: this.missCount,
    };
  }

  resetStats(): void {
    this.hitCount = 0;
    this.missCount = 0;
  }
}

let cacheInstance: TaskCacheManager | null = null;

export function getTaskCache(config?: CacheConfig): TaskCacheManager {
  if (!cacheInstance) {
    cacheInstance = new TaskCacheManager(config);
  }
  return cacheInstance;
}

/**
 * Reset the cache (for testing)
 */
export function resetTaskCache(): void {
  if (cacheInstance) {
    cacheInstance.invalidate();
    cacheInstance.resetStats();
  }
  cacheInstance = null;
}

/**
 * One-way session namespace for cache isolation. Never place a bearer token or
 * encryption secret in a cache key or diagnostic surface, even though this
 * cache is process-local.
 */
export function taskCacheNamespace(config: GsdConfig, e2eeSuffix?: string): string {
  const keyFile = config.encryptionKeyFile ?? process.env.GSD_ENCRYPTION_KEY_FILE ?? '';
  const rawKey = config.encryptionKey ?? process.env.GSD_ENCRYPTION_KEY ?? '';
  const pass = config.encryptionPassphrase ?? process.env.GSD_ENCRYPTION_PASSPHRASE ?? '';
  return createHash('sha256')
    .update(`${config.pocketBaseUrl}\0${config.authToken}\0${keyFile}\0${rawKey}\0${pass}\0${e2eeSuffix ?? ''}`)
    .digest('hex');
}
