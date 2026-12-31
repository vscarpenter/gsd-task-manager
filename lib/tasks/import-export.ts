import { getDb } from "@/lib/db";
import { createLogger } from "@/lib/logger";
import {
  archivedTaskRecordSchema,
  importPayloadSchema,
  smartViewSchema,
  taskRecordSchema,
  trashedTaskRecordSchema,
} from "@/lib/schema";
import type { ImportablePayload, ImportPayload, SmartViewRecord, TaskRecord } from "@/lib/types";
import { isoNow } from "@/lib/utils";
import { SCHEMA_LIMITS } from "@/lib/constants/schema";
import { assertRawSmartViewBounds } from "@/lib/tasks/smart-view-import-bounds";
import { readDefaultReminder } from "@/lib/notifications/default-reminder";
import { regenerateConflictingIds, remapTaskReferences } from "@/lib/tasks/import-id-remap";
import { forgetForResurrect } from "@/lib/sync/resurrect-ids";

/** Maximum number of tasks allowed in a single import to prevent storage DoS */
const MAX_IMPORT_TASKS = 10_000;

/** Maximum raw JSON string size (10 MB) to prevent memory exhaustion */
const MAX_IMPORT_SIZE_BYTES = 10 * 1024 * 1024;

/** Envelope version written by this build. See docs/adr/0014. */
const BACKUP_ENVELOPE_VERSION = "2.2.0";

function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

const logger = createLogger("IMPORT");

/** An export plus a count of records dropped because they failed validation. */
export interface ExportReport {
  json: string;
  /** Records (live, archived, and trashed tasks, plus smart views) left out of the backup as unreadable. */
  skippedCount: number;
}

/**
 * IndexedDB keeps undefined-valued keys, and a strict schema rejects one it
 * doesn't declare. JSON.stringify drops them anyway, so validate the record
 * as the backup will write it.
 */
function withoutUndefinedKeys(record: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));
}

/**
 * Read all tasks, keeping only those that pass the strict schema. A corrupt
 * task is skipped (not thrown) so one bad record never aborts the whole backup,
 * but the count is returned so callers can surface it instead of losing data
 * silently.
 */
async function collectExportableTasks(): Promise<{ tasks: TaskRecord[]; skippedCount: number }> {
  const db = getDb();
  const tasks = await db.tasks.toArray();
  const normalized: TaskRecord[] = [];
  let skippedCount = 0;
  for (const task of tasks) {
    const result = taskRecordSchema.safeParse(withoutUndefinedKeys(task));
    if (result.success) {
      normalized.push(result.data);
    } else {
      skippedCount++;
      logger.warn('Skipping corrupt task during export', { taskId: task.id });
    }
  }
  return { tasks: normalized, skippedCount };
}

/**
 * Read the archive, keeping only rows that pass the archived-record schema.
 *
 * Deliberately NOT `taskRecordSchema`: that schema is `.strict()` and declares no
 * `archivedAt`, so every archived row would fail and be counted as corrupt —
 * producing an empty archive in the backup that looks like an empty archive on
 * disk. See ADR 0014.
 */
async function collectExportableArchive(): Promise<{ tasks: TaskRecord[]; skippedCount: number }> {
  const db = getDb();
  const archived = await db.archivedTasks.toArray();
  const normalized: TaskRecord[] = [];
  let skippedCount = 0;
  for (const task of archived) {
    const result = archivedTaskRecordSchema.safeParse(withoutUndefinedKeys(task));
    if (result.success) {
      normalized.push(result.data as TaskRecord);
    } else {
      skippedCount++;
      logger.warn('Skipping corrupt archived task during export', { taskId: task.id });
    }
  }
  return { tasks: normalized, skippedCount };
}

/**
 * Collect every user-owned store for a backup.
 *
 * Device-local and account-identifying stores are excluded by omission rather
 * than by filtering: `syncMetadata` carries email / userId / deviceId, and a
 * backup is a file people mail themselves. See ADR 0014 for the full table.
 */
/** Trash rows for the backup. Restoring one resumes its retention clock. */
async function collectExportableTrash(): Promise<{ tasks: TaskRecord[]; skippedCount: number }> {
  const db = getDb();
  const trashed = await db.deletedTasks.toArray();
  const normalized: TaskRecord[] = [];
  let skippedCount = 0;
  for (const task of trashed) {
    const result = trashedTaskRecordSchema.safeParse(withoutUndefinedKeys(task));
    if (result.success) normalized.push(result.data as TaskRecord);
    else {
      skippedCount++;
      logger.warn('Skipping corrupt trashed task during export', { taskId: task.id });
    }
  }
  return { tasks: normalized, skippedCount };
}

/**
 * Read the smart views, keeping only rows the import path would accept.
 *
 * Mirrors the task/archive/trash collectors. Smart views were the one store
 * emitted straight out of Dexie, so a legacy row produced a backup this same
 * build refused to restore — and the over-cap case threw, which bricked export
 * entirely for a user with no smart-view delete surface to recover through.
 */
function partitionRepresentableViews(candidates: unknown[]): {
  views: SmartViewRecord[];
  skipped: number;
} {
  const views: SmartViewRecord[] = [];
  let skipped = 0;
  for (const candidate of candidates) {
    const result = smartViewSchema.safeParse(candidate);
    if (result.success) views.push(result.data as SmartViewRecord);
    else skipped++;
  }
  return { views, skipped };
}

async function collectExportableSmartViews(): Promise<{
  smartViews: SmartViewRecord[];
  skippedCount: number;
}> {
  const db = getDb();
  const { views, skipped } = partitionRepresentableViews(await db.smartViews.toArray());
  const smartViews = views.slice(0, SCHEMA_LIMITS.MAX_SMART_VIEWS);
  const skippedCount = skipped + (views.length - smartViews.length);

  if (skippedCount > 0) {
    logger.warn('Skipped smart views during export', { count: skippedCount });
  }
  return { smartViews, skippedCount };
}

async function collectUserOwnedStores() {
  const db = getDb();
  const [smartViews, notificationSettings, archiveSettings, appPreferences] = await Promise.all([
    collectExportableSmartViews(),
    db.notificationSettings.get("settings"),
    db.archiveSettings.get("settings"),
    db.appPreferences.get("preferences"),
  ]);
  return {
    smartViews: smartViews.smartViews,
    skippedCount: smartViews.skippedCount,
    notificationSettings,
    archiveSettings,
    appPreferences,
  };
}

/**
 * Build the backup envelope once, reporting how many records were unreadable.
 *
 * Single source for both `exportTasks` and `exportToJsonWithReport`, so the file
 * a user downloads can never contain less than the API says it does.
 */
async function buildBackup(): Promise<{ payload: ImportPayload; skippedCount: number }> {
  const [live, archive, trash, stores] = await Promise.all([
    collectExportableTasks(),
    collectExportableArchive(),
    collectExportableTrash(),
    collectUserOwnedStores(),
  ]);

  const payload: ImportPayload = {
    version: BACKUP_ENVELOPE_VERSION,
    exportedAt: isoNow(),
    tasks: live.tasks,
    archivedTasks: archive.tasks,
    deletedTasks: trash.tasks,
    smartViews: stores.smartViews as ImportPayload["smartViews"],
    ...(stores.notificationSettings ? { notificationSettings: stores.notificationSettings } : {}),
    ...(stores.archiveSettings ? { archiveSettings: stores.archiveSettings } : {}),
    ...(stores.appPreferences ? { appPreferences: stores.appPreferences } : {}),
  };

  return {
    payload,
    skippedCount:
      live.skippedCount + archive.skippedCount + trash.skippedCount + stores.skippedCount,
  };
}

/**
 * Export every user-owned store as a structured payload (envelope 2.2.0).
 */
export async function exportTasks(): Promise<ImportPayload> {
  return (await buildBackup()).payload;
}

/** Resolve sync modules outside transaction to avoid detaching Dexie context */
async function resolveSyncDeps() {
  const [{ getSyncConfig }, { getSyncQueue }, { scheduleSyncAfterChange }] = await Promise.all([
    import("@/lib/sync/config"),
    import("@/lib/sync/queue"),
    import("@/lib/tasks/crud/helpers"),
  ]);
  return {
    getSyncConfig,
    queue: getSyncQueue(),
    scheduleSyncAfterChange,
  };
}

/**
 * Write the archive, upholding the ADR 0013 tombstone rules.
 *
 * Rule 1 — an id lives in `tasks` or `archivedTasks`, never both. A payload
 * listing an id in both is self-contradictory; the live copy wins and the
 * archived duplicate is dropped, because resurrecting a tombstone over live work
 * loses data while dropping a redundant tombstone does not.
 *
 * Rule 3 — `put`, never `add`, so a re-import cannot raise a ConstraintError and
 * abort the surrounding transaction.
 *
 * Returns the number of archived records dropped, so the caller can report it
 * rather than swallow it.
 */
async function applyArchivedTasks(
  archivedTasks: TaskRecord[] | undefined,
  mode: "replace" | "merge"
): Promise<number> {
  // Silence is not an instruction to delete: a 1.0.0 backup says nothing about
  // the archive, so replace must leave it alone.
  if (!archivedTasks) return 0;

  const db = getDb();
  if (mode === "replace") await db.archivedTasks.clear();

  const liveIds = new Set((await db.tasks.toCollection().primaryKeys()) as string[]);
  const trashIds = new Set((await db.deletedTasks.toCollection().primaryKeys()) as string[]);
  const existingArchivedIds =
    mode === "merge"
      ? new Set((await db.archivedTasks.toCollection().primaryKeys()) as string[])
      : new Set<string>();

  let dropped = 0;
  for (const task of archivedTasks) {
    if (liveIds.has(task.id)) {
      dropped++;
      continue;
    }
    if (existingArchivedIds.has(task.id) || (mode === "merge" && trashIds.has(task.id))) continue;
    if (mode === "replace") await db.deletedTasks.delete(task.id); // NOSONAR -- clear the tombstone before the ordered archive write.
    await db.archivedTasks.put(task); // NOSONAR -- preserve input order when imported snapshots share an id.
  }
  return dropped;
}

/**
 * Restore the trash. Same rules as the archive: an absent key means the backup
 * says nothing about trash, and a record already live elsewhere is skipped so an
 * id never occupies two lifecycle tables (ADR 0013, extended by ADR 0015).
 */
async function applyTrashedTasks(
  deletedTasks: TaskRecord[] | undefined,
  mode: "replace" | "merge"
): Promise<void> {
  if (!deletedTasks) return;
  const db = getDb();
  if (mode === "replace") await db.deletedTasks.clear();

  const liveIds = new Set((await db.tasks.toCollection().primaryKeys()) as string[]);
  const archivedIds = new Set((await db.archivedTasks.toCollection().primaryKeys()) as string[]);
  // A merge adds what is missing; a local Trash row keeps its edits and its retention clock.
  const existingTrashIds = new Set<string>(
    mode === "merge" ? ((await db.deletedTasks.toCollection().primaryKeys()) as string[]) : []);

  for (const task of deletedTasks) {
    if (liveIds.has(task.id) || archivedIds.has(task.id) || existingTrashIds.has(task.id)) continue;
    await db.deletedTasks.put(task);
  }
}

/**
 * Restore the smart views a backup carries, skipping any row this build cannot
 * represent and clipping at the storage cap. Returns how many were dropped.
 *
 * Rows arrive unvalidated by design (see `importPayloadSchema.smartViews`), so
 * this is where the shape bound is enforced — per row, never per payload.
 */
async function applySmartViews(
  smartViews: unknown[] | undefined,
  mode: "replace" | "merge"
): Promise<number> {
  if (!smartViews) return 0;
  const db = getDb();
  if (mode === "replace") await db.smartViews.clear();

  const { views: representable, skipped } = partitionRepresentableViews(smartViews);
  let skippedCount = skipped;

  // Overwriting a view the user already has consumes no room, so only genuinely
  // new ids count against the cap.
  const existingIds = await existingSmartViewIds(mode, representable);
  let stored = mode === "replace" ? 0 : await db.smartViews.count();

  for (const view of representable) {
    const isOverwrite = existingIds.has(view.id);
    if (!isOverwrite && stored >= SCHEMA_LIMITS.MAX_SMART_VIEWS) {
      skippedCount++;
      continue;
    }
    await db.smartViews.put(view as never);
    if (!isOverwrite) stored++;
  }

  return skippedCount;
}

async function existingSmartViewIds(
  mode: "replace" | "merge",
  views: SmartViewRecord[]
): Promise<Set<string>> {
  if (mode === "replace") return new Set();
  const db = getDb();
  const rows = await db.smartViews.bulkGet([...new Set(views.map((view) => view.id))]);
  return new Set(rows.filter((row) => row !== undefined).map((row) => row.id));
}

/** Settings singletons, applied on the restore path only. */
/** Only the settings singletons — smart views travel unvalidated and are applied separately. */
type SettingsBearingPayload = Pick<
  ImportPayload,
  "notificationSettings" | "archiveSettings" | "appPreferences"
>;

async function applySettings(parsed: SettingsBearingPayload): Promise<void> {
  const db = getDb();
  if (parsed.notificationSettings) await db.notificationSettings.put(parsed.notificationSettings);
  if (parsed.archiveSettings) await db.archiveSettings.put(parsed.archiveSettings);
  if (parsed.appPreferences) await db.appPreferences.put(parsed.appPreferences);
}

/** Every table a restore writes. A narrower scope would let a partial restore commit. */
function importTransactionTables(db: ReturnType<typeof getDb>) {
  return [
    db.tasks,
    db.archivedTasks,
    db.deletedTasks,
    db.smartViews,
    db.notificationSettings,
    db.archiveSettings,
    db.appPreferences,
    db.syncQueue,
    db.syncMetadata,
  ];
}

/** Write the live-task table, returning what sync needs to hear about. */
async function applyTasks(
  tasks: TaskRecord[],
  mode: "replace" | "merge"
): Promise<{ created: TaskRecord[]; deletedIds: string[] }> {
  const db = getDb();

  if (mode === "replace") {
    const existingIds = new Set((await db.tasks.toCollection().primaryKeys()) as string[]);
    const importedIds = new Set(tasks.map(t => t.id));
    const deletedIds = [...existingIds].filter(id => !importedIds.has(id));

    await db.tasks.clear();
    await db.archivedTasks.bulkDelete([...importedIds]);
    await db.deletedTasks.bulkDelete([...importedIds]);
    await forgetForResurrect([...importedIds]);
    await db.tasks.bulkAdd(tasks);
    return { created: tasks, deletedIds };
  }

  const existingTasks = await db.tasks.toArray();
  const [archivedIds, trashedIds] = await Promise.all([
    db.archivedTasks.toCollection().primaryKeys(), db.deletedTasks.toCollection().primaryKeys(),
  ]);
  const existingIds = new Set([...existingTasks.map(t => t.id), ...archivedIds, ...trashedIds] as string[]);
  const { tasks: regeneratedTasks, idMap } = regenerateConflictingIds(tasks, existingIds);
  const tasksToImport = remapTaskReferences(regeneratedTasks, idMap);
  await db.tasks.bulkAdd(tasksToImport);
  return { created: tasksToImport, deletedIds: [] };
}

/**
 * Import tasks from a payload with merge or replace mode
 */
/**
 * Enforce the import cap across every task-bearing store: a lossless backup
 * carries archived and deleted tasks too, and the guard exists to bound total
 * records written.
 */
export function assertWithinImportCap(parsed: {
  tasks: unknown[];
  archivedTasks?: unknown[];
  deletedTasks?: unknown[];
}): void {
  const totalTaskRecords =
    parsed.tasks.length + (parsed.archivedTasks?.length ?? 0) + (parsed.deletedTasks?.length ?? 0);
  if (totalTaskRecords > MAX_IMPORT_TASKS) {
    throw new Error(`Import exceeds maximum of ${MAX_IMPORT_TASKS.toLocaleString()} tasks. Please split into smaller files.`);
  }
}

/** Records the rows a restore could not take, so a partial restore is never silent. */
function reportImportSkips(counts: {
  skippedSmartViewCount: number;
  droppedArchivedCount: number;
}): void {
  if (counts.skippedSmartViewCount > 0) {
    logger.warn('Skipped smart views this build cannot represent', {
      count: counts.skippedSmartViewCount,
    });
  }
  if (counts.droppedArchivedCount > 0) {
    logger.warn('Dropped archived records that were also present as live tasks', {
      count: counts.droppedArchivedCount,
    });
  }
}

/** The default reminder this device will hold once the import finishes. */
async function defaultInEffectAfter(parsed: SettingsBearingPayload, mode: "replace" | "merge"): Promise<number> {
  const restored = mode === "replace" ? parsed.notificationSettings?.defaultReminder : undefined;
  return restored ?? (await readDefaultReminder());
}

async function prepareImport(payload: ImportablePayload, mode: "replace" | "merge") {
  assertRawSmartViewBounds(payload);
  const result = importPayloadSchema.safeParse(payload);
  if (!result.success) {
    throw new Error(`Invalid import data: ${result.error.issues.map(i => i.message).join(", ")}`);
  }
  const parsed = result.data;

  assertWithinImportCap(parsed);

  // A backup with no offset takes the default in effect once the import finishes, so the
  // value is a number on every device (D-10). A Replace adopts the backup's settings, so
  // that is the backup's default; a Merge keeps this device's. Old backups stay importable.
  const defaultReminder = await defaultInEffectAfter(parsed, mode);
  parsed.tasks = parsed.tasks.map((task) => ({
    ...task,
    notifyBefore: task.notifyBefore ?? defaultReminder,
  }));

  return parsed;
}

import { isRuntimeReplaceImportBlocked } from "@/lib/sync/e2ee-runtime";

function assertReplaceModeAllowed(mode: "replace" | "merge", syncEnabled: boolean): void {
  if (mode === "replace" && syncEnabled && isRuntimeReplaceImportBlocked()) {
    throw new Error(
      "Unlock your encrypted sync vault (or finish key migration/rotation) before replacing all tasks.",
    );
  }
}

export async function importTasks(payload: ImportablePayload, mode: "replace" | "merge" = "replace"): Promise<void> {
  const db = getDb();
  const parsed = await prepareImport(payload, mode);
  const { getSyncConfig, queue, scheduleSyncAfterChange } = await resolveSyncDeps();

  let droppedArchivedCount = 0;
  let skippedSmartViewCount = 0;

  const syncEnabled = await db.transaction(
    "rw",
    importTransactionTables(db),
    async () => {
      const syncEnabled = (await getSyncConfig())?.enabled ?? false;
      assertReplaceModeAllowed(mode, syncEnabled);
      // Replace is a new local decision, so old snapshots cannot replay over it.
      const superseded = mode === "replace" ? await db.syncQueue.toArray() : [];
      if (mode === "replace") await db.syncQueue.clear();
      if (mode === "replace" && syncEnabled) {
        const restoredAt = isoNow();
        parsed.tasks = parsed.tasks.map((task) => ({ ...task, updatedAt: restoredAt }));
      }
      const { created: tasksToCreate, deletedIds } = await applyTasks(parsed.tasks, mode);
      const importedIds = new Set(tasksToCreate.map((task) => task.id));
      const taskIdsToDelete = [...new Set([
        ...deletedIds, ...superseded.filter((row) => !importedIds.has(row.taskId)).map((row) => row.taskId),
      ])];

      droppedArchivedCount = await applyArchivedTasks(parsed.archivedTasks, mode);
      await applyTrashedTasks(parsed.deletedTasks, mode);
      skippedSmartViewCount = await applySmartViews(parsed.smartViews, mode);
      // Settings belong to the restore path: merging combines task lists, it
      // does not adopt another device's configuration.
      if (mode === "replace") await applySettings(parsed);

      if (syncEnabled) {
        // Archived rows are never synced — the remote copy is deleted when a
        // task is archived (ADR 0013).
        await Promise.all([
          ...taskIdsToDelete.map((id) => queue.enqueue('delete', id, null)),
          ...tasksToCreate.map((task) => queue.enqueue('create', task.id, task)),
        ]);
      }
      return syncEnabled;
    });

  reportImportSkips({ skippedSmartViewCount, droppedArchivedCount });

  if (syncEnabled) {
    scheduleSyncAfterChange();
  }
}

/** Reject a raw file over the size cap before it is parsed. */
export function assertWithinImportSize(raw: string): void {
  const importSizeBytes = getUtf8ByteLength(raw);
  if (importSizeBytes > MAX_IMPORT_SIZE_BYTES) {
    throw new Error(`Import file is too large (${(importSizeBytes / 1024 / 1024).toFixed(1)} MB). Maximum allowed size is ${MAX_IMPORT_SIZE_BYTES / 1024 / 1024} MB.`);
  }
}

export async function importFromJson(raw: string, mode: "replace" | "merge" = "replace"): Promise<void> {
  assertWithinImportSize(raw);

  try {
    const payload = JSON.parse(raw);
    await importTasks(payload, mode);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error("Invalid JSON format. Please ensure you selected a valid export file.");
    }
    // Re-throw validation errors from importTasks/schema with their original messages
    throw error;
  }
}

/**
 * Export all tasks as a JSON string plus a report of how many were skipped.
 * Use this when you need to tell the user that some records were unreadable.
 */
export async function exportToJsonWithReport(): Promise<ExportReport> {
  // Shares buildBackup with exportTasks: this is the path the Settings "Export
  // tasks" button uses, so anything it omits is omitted from every backup a user
  // actually takes.
  const { payload, skippedCount } = await buildBackup();
  return { json: JSON.stringify(payload, null, 2), skippedCount };
}

export async function exportToJson(): Promise<string> {
  return (await exportToJsonWithReport()).json;
}
