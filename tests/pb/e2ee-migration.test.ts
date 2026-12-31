import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DOCKER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docker");
const SHIPPED = path.join(DOCKER, "pb_migrations");
const HOSTED = path.join(DOCKER, "pb_hosted_migrations");

type MigrationFn = (app: object) => void;

interface FakeFieldsList {
  items: Array<Record<string, unknown>>;
  add: (field: Record<string, unknown>) => void;
}

interface FakeCollection {
  name: string;
  type: string;
  listRule: string | null;
  viewRule: string | null;
  createRule: string | null;
  updateRule: string | null;
  deleteRule: string | null;
  fields: FakeFieldsList;
  indexes: string[];
}

function loadMigration(dir: string): { file: string; up: MigrationFn; down: MigrationFn } {
  const files = readdirSync(dir).filter((f) => /^\d+_e2ee_collections\.js$/.test(f));
  expect(files).toHaveLength(1);
  const file = path.join(dir, files[0]);
  let up: MigrationFn | undefined;
  let down: MigrationFn | undefined;
  const fieldCtor = (type: string) =>
    class {
      constructor(opts: object) {
        Object.assign(this, { type }, opts);
      }
    };
  const sandbox = {
    migrate: (u: MigrationFn, d: MigrationFn) => {
      up = u;
      down = d;
    },
    Collection: class {
      fields: FakeFieldsList = {
        items: [],
        add(field: Record<string, unknown>) {
          this.items.push(field);
        },
      };
      constructor(opts: Record<string, unknown>) {
        if ("fields" in opts) {
          throw new Error("PocketBase JSVM requires col.fields.add(...), not constructor fields");
        }
        Object.assign(this, opts);
      }
    },
    RelationField: fieldCtor("relation"),
    TextField: fieldCtor("text"),
    SelectField: fieldCtor("select"),
    NumberField: fieldCtor("number"),
    JSONField: fieldCtor("json"),
    AutodateField: fieldCtor("autodate"),
  };
  vm.runInNewContext(readFileSync(file, "utf8"), sandbox, { filename: file });
  return { file: files[0], up: up!, down: down! };
}

function fakeApp(usersId: string | null) {
  const collections = new Map<string, FakeCollection>();
  if (usersId) {
    collections.set("users", {
      name: "users",
      type: "auth",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: { items: [], add: () => undefined },
      indexes: [],
    });
  }
  const queries: string[] = [];
  const app = {
    db: () => ({
      newQuery: (sql: string) => {
        queries.push(sql);
        return { execute: () => undefined };
      },
    }),
    findCollectionByNameOrId: (name: string) => {
      if (name === "users" && usersId) return { id: usersId, name: "users" };
      const col = collections.get(name);
      if (!col) throw new Error("sql: no rows in result set");
      return col;
    },
    save: (col: FakeCollection) => {
      collections.set(col.name, col);
    },
    delete: (col: FakeCollection) => {
      collections.delete(col.name);
    },
  };
  return { app, collections, queries };
}

describe("e2ee collections migration (Docker & hosted)", () => {
  it.each([
    ["docker/pb_migrations", SHIPPED],
    ["docker/pb_hosted_migrations", HOSTED],
  ])("creates user_vaults, encrypted_tasks, and rotation_staging dynamically bound to users.id (%s)", (_label, dir) => {
    const { app, collections, queries } = fakeApp("pbc_custom_users_id");
    const mig = loadMigration(dir);

    mig.up(app);

    expect(queries.some((q) => q.includes("_gsd_e2ee_cohort"))).toBe(true);
    const vaults = collections.get("user_vaults")!;
    const encTasks = collections.get("encrypted_tasks")!;
    const staging = collections.get("rotation_staging")!;
    expect(vaults).toBeDefined();
    expect(encTasks).toBeDefined();
    expect(staging).toBeDefined();

    // All user_vaults and rotation_staging API rules must be locked down (null).
    expect([vaults.listRule, vaults.viewRule, vaults.createRule, vaults.updateRule, vaults.deleteRule]).toEqual([
      null, null, null, null, null,
    ]);
    expect([staging.listRule, staging.viewRule, staging.createRule, staging.updateRule, staging.deleteRule]).toEqual([
      null, null, null, null, null,
    ]);
    // encrypted_tasks locks direct update/delete to guarded routes.
    expect(encTasks.updateRule).toBeNull();
    expect(encTasks.deleteRule).toBeNull();

    // Dynamic users.id cascadeDelete relation on all three collections.
    const userRel = vaults.fields.items.find((f) => f.name === "user");
    const ownerRel = encTasks.fields.items.find((f) => f.name === "owner");
    const stageRel = staging.fields.items.find((f) => f.name === "owner");
    expect(userRel).toMatchObject({ type: "relation", collectionId: "pbc_custom_users_id", cascadeDelete: true });
    expect(ownerRel).toMatchObject({ type: "relation", collectionId: "pbc_custom_users_id", cascadeDelete: true });
    expect(stageRel).toMatchObject({ type: "relation", collectionId: "pbc_custom_users_id", cascadeDelete: true });

    // Top-level validators (never options) + 2MB ciphertext cap + min: 1 task_id + explicit autodates.
    const ctField = encTasks.fields.items.find((f) => f.name === "ciphertext");
    expect(ctField).toMatchObject({ type: "text", min: 402, max: 2097152, required: true });
    expect(encTasks.fields.items.find((f) => f.name === "task_id")).toMatchObject({ type: "text", min: 1, max: 255 });
    expect(encTasks.fields.items.find((f) => f.name === "updated")).toMatchObject({ type: "autodate", onUpdate: true });

    // Idempotent re-run & clean down.
    mig.up(app);
    mig.down(app);
    expect(collections.has("user_vaults")).toBe(false);
    expect(collections.has("encrypted_tasks")).toBe(false);
    expect(collections.has("rotation_staging")).toBe(false);
  });

  it("returns early without throwing when users collection does not exist yet", () => {
    const { app, collections } = fakeApp(null);
    loadMigration(SHIPPED).up(app);
    expect(collections.size).toBe(0);
  });

  it("ships after every earlier migration in docker/pb_migrations", () => {
    const { file } = loadMigration(SHIPPED);
    const stamp = (name: string) => Number(name.split("_")[0]);
    const earlier = readdirSync(SHIPPED).filter((name) => name !== file);
    for (const name of earlier) expect(stamp(file), name).toBeGreaterThan(stamp(name));
  });
});
