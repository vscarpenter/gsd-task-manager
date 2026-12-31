/// <reference path="../pb_data/types.d.ts" />
// Isolated hosted-EC2 migration for api.vinny.io (NEVER point hosted at
// docker/pb_migrations, which holds server-side encryption backfills).
//
// Safe on both fresh and existing databases: dynamically resolves the live
// `users` collection ID, adds explicit AutodateFields before indexes, and is
// completely idempotent.
migrate((app) => {
  app.db().newQuery(
    "CREATE TABLE IF NOT EXISTS _gsd_e2ee_cohort ("
      + "user_id TEXT PRIMARY KEY NOT NULL, "
      + "first_plaintext_at TEXT, "
      + "deferred_at TEXT)",
  ).execute();

  let users;
  try {
    users = app.findCollectionByNameOrId("users");
  } catch {
    return;
  }

  function hasCollection(name) {
    try {
      app.findCollectionByNameOrId(name);
      return true;
    } catch {
      return false;
    }
  }

  function addFields(col, list) {
    for (const field of list) col.fields.add(field);
  }

  if (!hasCollection("user_vaults")) {
    const vaults = new Collection({
      name: "user_vaults",
      type: "base",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      indexes: ["CREATE UNIQUE INDEX idx_user_vaults_user ON user_vaults (user)"],
    });
    addFields(vaults, [
      new RelationField({ name: "user", collectionId: users.id, maxSelect: 1, required: true, cascadeDelete: true }),
      new TextField({ name: "vault_uuid", required: true, min: 36, max: 36 }),
      new SelectField({ name: "state", required: true, maxSelect: 1, values: ["migrating", "active", "rotating"] }),
      new NumberField({ name: "vault_version", required: true, min: 1, onlyInt: true }),
      new NumberField({ name: "key_version", required: true, min: 1, onlyInt: true }),
      new NumberField({ name: "passphrase_version", required: true, min: 1, onlyInt: true }),
      new NumberField({ name: "recovery_version", required: true, min: 1, onlyInt: true }),
      new SelectField({ name: "kdf", required: true, maxSelect: 1, values: ["pbkdf2-sha256", "argon2id"] }),
      new JSONField({ name: "kdf_params", required: true, maxSize: 1024 }),
      new TextField({ name: "kdf_salt", required: true, min: 43, max: 43 }),
      new TextField({ name: "recovery_salt", required: true, min: 43, max: 43 }),
      new TextField({ name: "vault_auth_salt", required: true, min: 43, max: 43 }),
      new TextField({ name: "wrapped_dek_passphrase", required: true, min: 80, max: 80 }),
      new TextField({ name: "wrapped_dek_recovery", required: true, min: 80, max: 80 }),
      new TextField({ name: "vault_auth_hash", required: true, min: 64, max: 64 }),
      new TextField({ name: "migration_device_id", max: 100 }),
      new TextField({ name: "migration_leased_until", max: 64 }),
      new TextField({ name: "migrated_at", max: 64 }),
      new NumberField({ name: "pending_key_version", min: 0, onlyInt: true }),
      new NumberField({ name: "pending_passphrase_version", min: 0, onlyInt: true }),
      new NumberField({ name: "pending_recovery_version", min: 0, onlyInt: true }),
      new TextField({ name: "pending_kdf", max: 32 }),
      new JSONField({ name: "pending_kdf_params", maxSize: 1024 }),
      new TextField({ name: "pending_kdf_salt", max: 43 }),
      new TextField({ name: "pending_recovery_salt", max: 43 }),
      new TextField({ name: "pending_vault_auth_salt", max: 43 }),
      new TextField({ name: "pending_wrapped_dek_passphrase", max: 80 }),
      new TextField({ name: "pending_wrapped_dek_recovery", max: 80 }),
      new TextField({ name: "pending_vault_auth_hash", max: 64 }),
      new TextField({ name: "rotation_device_id", max: 100 }),
      new TextField({ name: "rotation_leased_until", max: 64 }),
      new AutodateField({ name: "created", onCreate: true, onUpdate: false }),
      new AutodateField({ name: "updated", onCreate: true, onUpdate: true }),
    ]);
    app.save(vaults);
  }

  if (!hasCollection("encrypted_tasks")) {
    const encTasks = new Collection({
      name: "encrypted_tasks",
      type: "base",
      listRule: '@request.auth.id != "" && owner = @request.auth.id',
      viewRule: '@request.auth.id != "" && owner = @request.auth.id',
      createRule: '@request.auth.id != "" && owner = @request.auth.id',
      updateRule: null,
      deleteRule: null,
      indexes: [
        "CREATE UNIQUE INDEX idx_enc_tasks_task_id_owner ON encrypted_tasks (task_id, owner)",
        "CREATE INDEX idx_enc_tasks_owner_client_updated ON encrypted_tasks (owner, client_updated_at)",
        "CREATE INDEX idx_enc_tasks_owner_updated ON encrypted_tasks (owner, updated)",
      ],
    });
    addFields(encTasks, [
      new RelationField({ name: "owner", collectionId: users.id, maxSelect: 1, required: true, cascadeDelete: true }),
      new TextField({ name: "task_id", required: true, min: 1, max: 255 }),
      new TextField({ name: "client_updated_at", required: true, min: 10, max: 64 }),
      new TextField({ name: "device_id", max: 100 }),
      new NumberField({ name: "enc_version", required: true, min: 1, max: 255, onlyInt: true }),
      new NumberField({ name: "key_version", required: true, min: 1, onlyInt: true }),
      new TextField({ name: "ciphertext", required: true, min: 402, max: 2097152 }),
      new AutodateField({ name: "created", onCreate: true, onUpdate: false }),
      new AutodateField({ name: "updated", onCreate: true, onUpdate: true }),
    ]);
    app.save(encTasks);
  }

  if (!hasCollection("rotation_staging")) {
    const staging = new Collection({
      name: "rotation_staging",
      type: "base",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      indexes: ["CREATE UNIQUE INDEX idx_rotation_staging_owner_task ON rotation_staging (owner, task_id)"],
    });
    addFields(staging, [
      new RelationField({ name: "owner", collectionId: users.id, maxSelect: 1, required: true, cascadeDelete: true }),
      new TextField({ name: "task_id", required: true, min: 1, max: 255 }),
      new NumberField({ name: "key_version", required: true, min: 1, onlyInt: true }),
      new TextField({ name: "client_updated_at", required: true, min: 10, max: 64 }),
      new TextField({ name: "ciphertext", required: true, min: 402, max: 2097152 }),
    ]);
    app.save(staging);
  }
}, (app) => {
  for (const name of ["rotation_staging", "encrypted_tasks", "user_vaults"]) {
    try {
      const col = app.findCollectionByNameOrId(name);
      app.delete(col);
    } catch {
      // Already absent.
    }
  }
});
