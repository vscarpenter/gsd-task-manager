import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/lib/db";
import { wipeLocalData } from "@/lib/reset-local-data";
import { disableSync } from "@/lib/sync/config/disable";
import {
  decryptTaskPayload,
  encryptTaskPayload,
  generateDek,
  importNonExtractableDek,
  type EncryptedTaskPayloadV1,
} from "@/lib/sync/e2ee";
import type { E2EEPinRecord, PBSyncConfig } from "@/lib/sync/types";

const SAMPLE_TASK: EncryptedTaskPayloadV1 = {
  v: 1,
  title: "Verify Dexie v19 CryptoKey storage",
  description: "",
  urgent: true,
  important: true,
  quadrant: "urgent-important",
  due_date: "",
  completed: false,
  completed_at: "",
  recurrence: "none",
  tags: [],
  subtasks: [],
  dependencies: [],
  notification_enabled: true,
  notification_sent: false,
  notify_before: 15,
  last_notification_at: "",
  estimated_minutes: null,
  time_spent: 0,
  time_entries: [],
  snoozed_until: "",
  saved_at: "",
  focus_date: "",
  focus_rank: 0,
  client_created_at: "2026-12-31T10:00:00.000Z",
};

const BASE_SYNC_CONFIG: PBSyncConfig = {
  key: "sync_config",
  enabled: true,
  userId: "user_1",
  deviceId: "dev_1",
  deviceName: "Browser",
  email: "user@example.com",
  provider: "google",
  lastSyncAt: null,
  lastClientUpdatedAt: null,
  pullCursorVersion: 4,
  lastServerUpdatedAt: null,
  lastSuccessfulSyncAt: null,
  consecutiveFailures: 0,
  lastFailureAt: null,
  lastFailureReason: null,
  nextRetryAt: null,
  localTaskOwnerUserId: "user_1",
};

const BASE_PIN: E2EEPinRecord = {
  key: "e2ee_pin",
  ownerId: "user_1",
  vaultId: "vault_1",
  vaultUuid: "11111111-2222-4333-8444-555555555555",
  minKeyVersion: 1,
  minVaultVersion: 1,
  minPassphraseVersion: 1,
  minRecoveryVersion: 1,
};

describe("Dexie v19 encryptionKeys store", () => {
  beforeEach(async () => {
    const db = getDb();
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it("round-trips a non-extractable HKDF CryptoKey through IndexedDB and decrypts a task", async () => {
    const db = getDb();
    const rawDek = generateDek();
    const handle = await importNonExtractableDek(rawDek);
    await db.encryptionKeys.put({
      ownerId: "user_1",
      vaultId: "vault_1",
      vaultUuid: BASE_PIN.vaultUuid,
      keyVersion: 1,
      dekKey: handle.key,
      updatedAt: "2026-12-31T10:00:00.000Z",
    });

    const loaded = await db.encryptionKeys.get("user_1");
    expect(loaded).toBeDefined();
    expect(loaded!.dekKey.extractable).toBe(false);

    const meta = {
      owner: "user_1",
      taskId: "task_dexie_001",
      clientUpdatedAt: "2026-12-31T10:05:00.000Z",
      encVersion: 1 as const,
      keyVersion: 1,
    };
    const ciphertext = await encryptTaskPayload(rawDek, meta, SAMPLE_TASK);
    const decrypted = await decryptTaskPayload({ kind: "hkdf", key: loaded!.dekKey }, meta, ciphertext);
    expect(decrypted).toEqual(SAMPLE_TASK);
  });

  it("clears cached DEK on disableSync while preserving e2ee_pin for downgrade detection", async () => {
    const db = getDb();
    const handle = await importNonExtractableDek(generateDek());
    await db.syncMetadata.put(BASE_SYNC_CONFIG);
    await db.syncMetadata.put(BASE_PIN);
    await db.encryptionKeys.put({
      ownerId: "user_1",
      vaultId: "vault_1",
      vaultUuid: BASE_PIN.vaultUuid,
      keyVersion: 1,
      dekKey: handle.key,
      updatedAt: "2026-12-31T10:00:00.000Z",
    });

    await disableSync("everything");

    expect(await db.encryptionKeys.count()).toBe(0);
    expect(await db.syncMetadata.get("e2ee_pin")).toEqual(BASE_PIN);
  });

  it("clears both encryptionKeys and e2ee_pin during wipeLocalData", async () => {
    const db = getDb();
    const handle = await importNonExtractableDek(generateDek());
    await db.syncMetadata.put(BASE_SYNC_CONFIG);
    await db.syncMetadata.put(BASE_PIN);
    await db.encryptionKeys.put({
      ownerId: "user_1",
      vaultId: "vault_1",
      vaultUuid: BASE_PIN.vaultUuid,
      keyVersion: 1,
      dekKey: handle.key,
      updatedAt: "2026-12-31T10:00:00.000Z",
    });

    const result = await wipeLocalData();

    expect(result.errors).toEqual([]);
    expect(await db.encryptionKeys.count()).toBe(0);
    expect(await db.syncMetadata.get("e2ee_pin")).toBeUndefined();
    const preserved = await db.syncMetadata.get("sync_config");
    expect(preserved).toBeDefined();
  });
});
