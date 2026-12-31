import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

class ApiError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message);
  }
}

class BadRequestError extends ApiError {
  constructor(message: string, data?: unknown) {
    super(400, message, data);
  }
}

class ForbiddenError extends ApiError {
  constructor(message: string, data?: unknown) {
    super(403, message, data);
  }
}

class NotFoundError extends ApiError {
  constructor() {
    super(404, "Not found");
  }
}

const security = {
  sha256: (text: string) => createHash("sha256").update(text).digest("hex"),
  equal: (a: string, b: string) => a === b,
};

function loadModule<T>(relPath: string): T {
  const mod: { exports: unknown } = { exports: {} };
  const globals = {
    module: mod,
    exports: mod.exports,
    ApiError,
    BadRequestError,
    ForbiddenError,
    NotFoundError,
    DynamicModel: class {
      constructor(shape: object) {
        Object.assign(this, shape);
      }
    },
    arrayOf: (model: unknown) => [model],
    Record: class {
      id = `rec_${Math.random().toString(36).slice(2, 10)}`;
      fields: Record<string, unknown> = {};
      constructor(public collection: unknown) {}
      set(k: string, v: unknown) { this.fields[k] = v; }
      get(k: string) { return this.fields[k]; }
      getString(k: string) { return String(this.fields[k] ?? ""); }
      getInt(k: string) { return Number(this.fields[k] ?? 0); }
    },
    $dbx: { exp: (sql: string, params: Record<string, unknown>) => ({ sql, params }) },
  };
  vm.runInNewContext(readFileSync(resolve(relPath), "utf8"), globals, { filename: relPath });
  return mod.exports as T;
}

const common = loadModule<Record<string, (...args: unknown[]) => unknown>>("docker/pb_hooks/e2ee-common.js");
const vaultContract = loadModule<Record<string, (...args: unknown[]) => unknown>>("docker/pb_hooks/e2ee-vault-contract.js");
const migrationContract = loadModule<Record<string, (...args: unknown[]) => unknown>>("docker/pb_hooks/e2ee-migration-contract.js");
const rotationContract = loadModule<Record<string, (...args: unknown[]) => unknown>>("docker/pb_hooks/e2ee-rotation-contract.js");
const encWriteContract = loadModule<Record<string, (...args: unknown[]) => unknown>>("docker/pb_hooks/encrypted-task-write-contract.js");

const SALT43 = "A".repeat(43);
const WRAP80 = "B".repeat(80);
const PROOF1 = "C".repeat(43);
const HASH1 = security.sha256(PROOF1);
const PROOF2 = "D".repeat(43);
const HASH2 = security.sha256(PROOF2);
const PROOF_NEW = "E".repeat(43);
const HASH_NEW = security.sha256(PROOF_NEW);
const HASH_NEW_NEXT = security.sha256("F".repeat(43));
const CIPHER410 = "G".repeat(410);
const VAULT_UUID = "11111111-2222-4333-8444-555555555555";
const VAULT_UUID_2 = "22222222-3333-4444-8555-666666666666";

function makeRecord(id: string, initial: Record<string, unknown>) {
  const fields = { ...initial };
  return {
    id,
    fields,
    set: (k: string, v: unknown) => { fields[k] = v; },
    get: (k: string) => fields[k],
    getString: (k: string) => String(fields[k] ?? ""),
    getInt: (k: string) => Number(fields[k] ?? 0),
    load: (patch: Record<string, unknown>) => Object.assign(fields, patch),
  };
}

function makeJwtWithExp(expSec: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ id: "user_1", exp: expSec })).toString("base64url");
  return `${header}.${payload}.sig`;
}

describe("e2ee-common & e2ee-vault-contract", () => {
  it("never includes 403/forbidden/auth words in the E2EE required message", () => {
    const msg = String(common.E2EE_REQUIRED_MESSAGE).toLowerCase();
    expect(msg).not.toContain("403");
    expect(msg).not.toContain("forbidden");
    expect(msg).not.toContain("auth");
  });

  it("classifies accountMode accurately across new, legacy empty, deferred, and e2ee_only cohorts", () => {
    const env = (overrides: Record<string, string>) => (k: string) => overrides[k] ?? "";
    const makeEv = (created: string, taskCount: number, inCohort: boolean) => ({
      auth: { id: "user_1", getDateTime: () => created },
      app: {
        findFirstRecordByFilter: () => { throw new Error("not found"); },
        countRecords: () => taskCount,
        db: () => ({
          newQuery: () => ({
            bind: () => ({
              one: (m: { count: number }) => { m.count = inCohort ? 1 : 0; },
            }),
          }),
        }),
      },
      json: (status: number, body: unknown) => ({ status, body }),
    });

    // Post-cutoff brand-new user with 0 tasks and no cohort history -> new_e2ee_default
    const newRes = vaultContract.getVault(
      makeEv("2027-02-01 10:00:00.000Z", 0, false),
      common,
      env({ GSD_E2EE_ENROLL_ENABLED: "true", GSD_E2EE_DEFAULT_NEW_ACCOUNTS_AFTER: "2027-01-15T00:00:00.000Z" }),
    ) as { status: number; body: { accountMode: string; enrollEnabled: boolean } };
    expect(newRes.body.accountMode).toBe("new_e2ee_default");
    expect(newRes.body.enrollEnabled).toBe(true);

    // Pre-cutoff existing user who happens to have 0 tasks -> legacy_opt_in (never falsely enrolled!)
    const legacyEmpty = vaultContract.getVault(
      makeEv("2026-08-01 10:00:00.000Z", 0, false),
      common,
      env({ GSD_E2EE_ENROLL_ENABLED: "true", GSD_E2EE_DEFAULT_NEW_ACCOUNTS_AFTER: "2027-01-15T00:00:00.000Z" }),
    ) as { body: { accountMode: string } };
    expect(legacyEmpty.body.accountMode).toBe("legacy_opt_in");

    // Post-cutoff user who previously wrote plaintext or deferred -> legacy_opt_in
    const deferred = vaultContract.getVault(
      makeEv("2027-02-01 10:00:00.000Z", 0, true),
      common,
      env({ GSD_E2EE_ENROLL_ENABLED: "true", GSD_E2EE_DEFAULT_NEW_ACCOUNTS_AFTER: "2027-01-15T00:00:00.000Z" }),
    ) as { body: { accountMode: string } };
    expect(deferred.body.accountMode).toBe("legacy_opt_in");

    // GSD_E2EE_ONLY=true -> e2ee_required
    const e2eeOnly = vaultContract.getVault(
      makeEv("2026-08-01 10:00:00.000Z", 0, true),
      common,
      env({ GSD_E2EE_ONLY: "true" }),
    ) as { body: { accountMode: string } };
    expect(e2eeOnly.body.accountMode).toBe("e2ee_required");
  });

  it("blocks PATCH /vault without valid DEK Proof-of-Possession and while rotating", () => {
    const vault = makeRecord("v1", {
      user: "user_1",
      vault_uuid: VAULT_UUID,
      state: "active",
      vault_version: 1,
      key_version: 1,
      passphrase_version: 1,
      recovery_version: 1,
      kdf: "pbkdf2-sha256",
      kdf_params: { iterations: 600000 },
      kdf_salt: SALT43,
      recovery_salt: SALT43,
      vault_auth_salt: SALT43,
      wrapped_dek_passphrase: WRAP80,
      wrapped_dek_recovery: WRAP80,
      vault_auth_hash: HASH1,
    });
    const save = vi.fn();
    const makeEv = (body: object) => ({
      auth: { id: "user_1" },
      requestInfo: () => ({ body }),
      app: {
        runInTransaction: (fn: (tx: unknown) => void) =>
          fn({ findFirstRecordByFilter: () => vault, save }),
      },
      json: (status: number, res: unknown) => ({ status, res }),
    });

    // Wrong PoP -> 403 structured error
    const badPop = vaultContract.updateVault(
      makeEv({
        expected_vault_version: 1,
        auth_proof: "X".repeat(43),
        next_auth_hash: HASH2,
        kdf: "pbkdf2-sha256",
        kdf_params: { iterations: 600000 },
        kdf_salt: SALT43,
        wrapped_dek_passphrase: WRAP80,
      }),
      common,
      security,
    ) as { status: number; res: { data: { code: string } } };
    expect(badPop.status).toBe(403);
    expect(badPop.res.data.code).toBe("invalid_vault_proof");

    // Valid PoP -> 200, increments vault_version and passphrase_version only
    const ok = vaultContract.updateVault(
      makeEv({
        expected_vault_version: 1,
        auth_proof: PROOF1,
        next_auth_hash: HASH2,
        kdf: "pbkdf2-sha256",
        kdf_params: { iterations: 600000 },
        kdf_salt: SALT43,
        wrapped_dek_passphrase: WRAP80,
      }),
      common,
      security,
    ) as { status: number; res: { vault: { vault_version: number; passphrase_version: number; recovery_version: number } } };
    expect(ok.status).toBe(200);
    expect(ok.res.vault.vault_version).toBe(2);
    expect(ok.res.vault.passphrase_version).toBe(2);
    expect(ok.res.vault.recovery_version).toBe(1);

    // State = rotating -> 409 structured error
    vault.set("state", "rotating");
    const busy = vaultContract.updateVault(
      makeEv({
        expected_vault_version: 2,
        auth_proof: PROOF2,
        next_auth_hash: HASH1,
        kdf: "pbkdf2-sha256",
        kdf_params: { iterations: 600000 },
        kdf_salt: SALT43,
        wrapped_dek_passphrase: WRAP80,
      }),
      common,
      security,
    ) as { status: number; res: { data: { code: string } } };
    expect(busy.status).toBe(409);
    expect(busy.res.data.code).toBe("vault_busy");
  });

  it("enforces fresh OAuth sign-in (<= 5 min) and new vault_uuid on atomic vault reset", () => {
    const nowMs = Date.UTC(2027, 0, 1, 12, 0, 0);
    const duration = 30 * 24 * 60 * 60;
    const staleJwt = makeJwtWithExp(Math.floor(nowMs / 1000) - 600 + duration);
    const freshJwt = makeJwtWithExp(Math.floor(nowMs / 1000) - 60 + duration);

    const existingVault = makeRecord("v1", { vault_uuid: VAULT_UUID });
    const queries: string[] = [];
    const makeEv = (jwt: string, newUuid: string) => ({
      auth: { id: "user_1" },
      requestInfo: () => ({
        headers: { authorization: jwt },
        body: {
          confirm: "RESET_VAULT",
          vault: {
            vault_uuid: newUuid,
            kdf: "pbkdf2-sha256",
            kdf_params: { iterations: 600000 },
            kdf_salt: SALT43,
            recovery_salt: SALT43,
            vault_auth_salt: SALT43,
            wrapped_dek_passphrase: WRAP80,
            wrapped_dek_recovery: WRAP80,
            vault_auth_hash: HASH1,
          },
        },
      }),
      app: {
        findCollectionByNameOrId: (name: string) =>
          name === "users" ? { authToken: { duration } } : { name },
        db: () => ({ newQuery: (q: string) => { queries.push(q); return { execute: () => undefined }; } }),
        runInTransaction: (fn: (tx: unknown) => void) =>
          fn({
            findCollectionByNameOrId: (name: string) => ({ name }),
            findFirstRecordByFilter: () => existingVault,
            countRecords: () => 0,
            delete: vi.fn(),
            save: vi.fn(),
            db: () => ({
              newQuery: (q: string) => {
                queries.push(q);
                return { bind: () => ({ execute: () => undefined }), execute: () => undefined };
              },
            }),
          }),
      },
      json: (status: number, body: unknown) => ({ status, body }),
    });

    const staleRes = vaultContract.resetVault(makeEv(staleJwt, VAULT_UUID_2), common, nowMs) as {
      status: number;
      body: { data: { code: string } };
    };
    expect(staleRes.status).toBe(403);
    expect(staleRes.body.data.code).toBe("fresh_auth_required");
    expect(() => vaultContract.resetVault(makeEv(freshJwt, VAULT_UUID), common, nowMs)).toThrow("new vault_uuid");
    const ok = vaultContract.resetVault(makeEv(freshJwt, VAULT_UUID_2), common, nowMs) as { status: number };
    expect(ok.status).toBe(200);
    expect(queries.some((q) => q.includes("DELETE FROM encrypted_tasks"))).toBe(true);
    expect(queries.some((q) => q.includes("DELETE FROM rotation_staging"))).toBe(true);
  });
});

describe("e2ee-rotation-contract & encrypted-task-write-contract", () => {
  it("supports fast-path rotation (0 tasks -> immediate V+1) and two-step rotation with lossless abort", () => {
    const makeVault = () =>
      makeRecord("v1", {
        user: "user_1",
        vault_uuid: VAULT_UUID,
        state: "active",
        vault_version: 1,
        key_version: 1,
        passphrase_version: 1,
        recovery_version: 1,
        kdf: "pbkdf2-sha256",
        kdf_params: { iterations: 600000 },
        kdf_salt: SALT43,
        recovery_salt: SALT43,
        vault_auth_salt: SALT43,
        wrapped_dek_passphrase: WRAP80,
        wrapped_dek_recovery: WRAP80,
        vault_auth_hash: HASH1,
      });

    const startBody = {
      expected_vault_version: 1,
      auth_proof: PROOF1,
      next_auth_hash: HASH2,
      pending_key_version: 2,
      pending_passphrase_version: 2,
      pending_recovery_version: 2,
      pending_kdf: "pbkdf2-sha256",
      pending_kdf_params: { iterations: 600000 },
      pending_kdf_salt: SALT43,
      pending_recovery_salt: SALT43,
      pending_vault_auth_salt: SALT43,
      pending_wrapped_dek_passphrase: WRAP80,
      pending_wrapped_dek_recovery: WRAP80,
      pending_vault_auth_hash: HASH_NEW,
      device_id: "dev_1",
    };

    // Fast-path: 0 tasks -> immediately active at kv=2, vv=2, vault_auth_hash=HASH_NEW (unrevealed!)
    const vFast = makeVault();
    const fastRes = rotationContract.startRotation(
      {
        auth: { id: "user_1" },
        requestInfo: () => ({ body: startBody }),
        app: {
          runInTransaction: (fn: (tx: unknown) => void) =>
            fn({
              findFirstRecordByFilter: () => vFast,
              countRecords: () => 0,
              save: vi.fn(),
              db: () => ({ newQuery: () => ({ bind: () => ({ execute: () => undefined }) }) }),
            }),
        },
        json: (status: number, body: unknown) => ({ status, body }),
      },
      common,
      security,
    ) as { body: { state: string; vault: { key_version: number; vault_version: number; vault_auth_hash: string } } };
    expect(fastRes.body.state).toBe("active");
    expect(fastRes.body.vault.key_version).toBe(2);
    expect(fastRes.body.vault.vault_version).toBe(2);
    expect(fastRes.body.vault.vault_auth_hash).toBe(HASH_NEW);

    // Two-step: 3 tasks -> rotating at vv=2, keeps DEK_old PoP HASH2 for lossless abort
    const vTwo = makeVault();
    const twoRes = rotationContract.startRotation(
      {
        auth: { id: "user_1" },
        requestInfo: () => ({ body: startBody }),
        app: {
          runInTransaction: (fn: (tx: unknown) => void) =>
            fn({
              findFirstRecordByFilter: () => vTwo,
              countRecords: () => 3,
              save: vi.fn(),
              db: () => ({ newQuery: () => ({ bind: () => ({ execute: () => undefined }) }) }),
            }),
        },
        json: (status: number, body: unknown) => ({ status, body }),
      },
      common,
      security,
    ) as { body: { state: string; remaining: number } };
    expect(twoRes.body.state).toBe("rotating");
    expect(twoRes.body.remaining).toBe(3);

    // Finalize fails closed (409) if staging anti-join finds missing rows
    const makeFinalizeEv = (missing: number) => ({
      auth: { id: "user_1" },
      requestInfo: () => ({
        body: {
          expected_vault_version: 2,
          pending_auth_proof: PROOF_NEW,
          next_new_auth_hash: HASH_NEW_NEXT,
        },
      }),
      app: {
        db: () => ({ newQuery: () => ({ execute: () => undefined }) }),
        runInTransaction: (fn: (tx: unknown) => void) =>
          fn({
            findFirstRecordByFilter: () => vTwo,
            save: vi.fn(),
            db: () => ({
              newQuery: () => ({
                bind: () => ({
                  one: (m: { missing: number }) => { m.missing = missing; },
                  execute: () => undefined,
                }),
                execute: () => undefined,
              }),
            }),
          }),
      },
      json: (status: number, body: unknown) => ({ status, body }),
    });
    const incomplete = rotationContract.finalizeRotation(makeFinalizeEv(2), common, security) as {
      status: number;
      body: { data: { code: string; missing: number } };
    };
    expect(incomplete.status).toBe(409);
    expect(incomplete.body.data).toEqual({ code: "rotation_incomplete", missing: 2 });

    // Finalize succeeds when missing == 0 -> kv=2, vv=3, active
    const fin = rotationContract.finalizeRotation(makeFinalizeEv(0), common, security) as {
      body: { vault: { state: string; key_version: number; vault_version: number; vault_auth_hash: string } };
    };
    expect(fin.body.vault.state).toBe("active");
    expect(fin.body.vault.key_version).toBe(2);
    expect(fin.body.vault.vault_version).toBe(3);
    expect(fin.body.vault.vault_auth_hash).toBe(HASH_NEW_NEXT);
  });

  it("enforces active vault, key_version match, and CAS expected_version on encrypted_tasks PATCH", () => {
    const vault = makeRecord("v1", { state: "active", key_version: 2 });
    const rec = makeRecord("et1", {
      owner: "user_1",
      task_id: "t1",
      client_updated_at: "2027-01-01T10:00:00.000Z",
      enc_version: 1,
      key_version: 2,
      ciphertext: CIPHER410,
    });
    const save = vi.fn();
    const makeEv = (expected: string, data: object) => ({
      auth: { id: "user_1" },
      request: { pathValue: () => "et1" },
      requestInfo: () => ({ body: { expected_version: expected, data } }),
      app: {
        runInTransaction: (fn: (tx: unknown) => void) =>
          fn({ findFirstRecordByFilter: () => vault, findRecordById: () => rec, save }),
      },
      noContent: (s: number) => s,
      json: (status: number, body: unknown) => ({ status, body }),
    });

    // Wrong key_version -> 409 structured error
    const wrongKv = encWriteContract.conditionalEncryptedWrite(
      makeEv("2027-01-01T10:00:00.000Z", {
        client_updated_at: "2027-01-01T10:01:00.000Z",
        enc_version: 1,
        key_version: 1,
        ciphertext: CIPHER410,
      }),
      "update",
      common,
    ) as { status: number; body: { data: { code: string } } };
    expect(wrongKv.status).toBe(409);
    expect(wrongKv.body.data.code).toBe("key_version_mismatch");

    // Valid patch -> 204
    expect(
      encWriteContract.conditionalEncryptedWrite(
        makeEv("2027-01-01T10:00:00.000Z", {
          client_updated_at: "2027-01-01T10:01:00.000Z",
          enc_version: 1,
          key_version: 2,
          ciphertext: CIPHER410,
        }),
        "update",
        common,
      ),
    ).toBe(204);

    // Rotating vault blocks writes -> 409 structured error
    vault.set("state", "rotating");
    const rotBlocked = encWriteContract.conditionalEncryptedWrite(
      makeEv("2027-01-01T10:01:00.000Z", {
        client_updated_at: "2027-01-01T10:02:00.000Z",
        enc_version: 1,
        key_version: 2,
        ciphertext: CIPHER410,
      }),
      "update",
      common,
    ) as { status: number; body: { data: { code: string } } };
    expect(rotBlocked.status).toBe(409);
    expect(rotBlocked.body.data.code).toBe("vault_not_active");
  });

  it("stops immediately when PocketBase e.json() returns undefined on a handled transaction error", () => {
    // Real PocketBase Goja's e.json() returns nil/undefined on write success.
    // Callers must check tx.handled rather than truthiness of e.json()'s return value.
    const migratingVault = makeRecord("v_mig", {
      user: "user_1",
      vault_uuid: VAULT_UUID,
      state: "migrating",
      vault_version: 1,
      key_version: 1,
      passphrase_version: 1,
      recovery_version: 1,
    });
    const migJson = vi.fn(() => undefined);
    const migRes = migrationContract.finalizeMigration(
      {
        auth: { id: "user_1" },
        app: {
          runInTransaction: (fn: (tx: unknown) => void) =>
            fn({
              findFirstRecordByFilter: () => migratingVault,
              db: () => ({
                newQuery: () => ({
                  bind: () => ({
                    one: (m: { missing: number }) => { m.missing = 2; },
                  }),
                }),
              }),
            }),
        },
        json: migJson,
      },
      common,
    );
    expect(migRes).toBeUndefined();
    expect(migJson).toHaveBeenCalledTimes(1);
    expect(migJson).toHaveBeenCalledWith(
      409,
      expect.objectContaining({
        status: 409,
        data: expect.objectContaining({ code: "migration_incomplete", missing: 2 }),
      }),
    );

    const activeVault = makeRecord("v_rot", {
      user: "user_1",
      vault_uuid: VAULT_UUID,
      state: "active",
      vault_version: 2,
      key_version: 1,
      vault_auth_hash: HASH1,
    });
    const rotJson = vi.fn(() => undefined);
    const rotRes = rotationContract.startRotation(
      {
        auth: { id: "user_1" },
        requestInfo: () => ({
          body: {
            expected_vault_version: 1, // stale -> triggers fail(412)
            auth_proof: PROOF1,
            next_auth_hash: HASH2,
            kdf: "pbkdf2-sha256",
            kdf_params: { iterations: 600000 },
            next_kdf_salt: SALT43,
            next_recovery_salt: SALT43,
            next_vault_auth_salt: SALT43,
            next_wrapped_dek_passphrase: WRAP80,
            next_wrapped_dek_recovery: WRAP80,
            next_vault_auth_hash: HASH_NEW,
          },
        }),
        app: {
          runInTransaction: (fn: (tx: unknown) => void) =>
            fn({ findFirstRecordByFilter: () => activeVault }),
        },
        json: rotJson,
      },
      common,
      security,
    );
    expect(rotRes).toBeUndefined();
    expect(rotJson).toHaveBeenCalledTimes(1);
    expect(rotJson).toHaveBeenCalledWith(
      412,
      expect.objectContaining({
        status: 412,
        data: expect.objectContaining({ code: "vault_version_conflict" }),
      }),
    );
  });
});
