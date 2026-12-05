import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SKILLS = [".claude/skills/pb-collection/SKILL.md", ".agents/skills/pb-collection/SKILL.md"];

/** The number a doc states with "current version is N", or null when it states none. */
export function claimedSchemaVersion(doc: string): number | null {
  const match = /current version is (\d+)/.exec(doc);
  return match ? Number(match[1]) : null;
}

/** The highest database.version(N) a migrations file registers. */
export function latestDexieVersion(source: string): number {
  const versions = [...source.matchAll(/database\.version\((\d+)\)/g)].map((match) => Number(match[1]));
  return Math.max(...versions);
}

function dexieStep(skill: string): string {
  const start = skill.indexOf("### 4. Bump Dexie");
  const end = skill.indexOf("### 5.", start);
  return skill.slice(start, end);
}

describe("Dexie version source", () => {
  const migrations = readFileSync("lib/db-migrations.ts", "utf8");
  const latest = latestDexieVersion(migrations);

  it("rejects the version CLAUDE.md claimed before #639", () => {
    const shipped = "Database migrations in `lib/db.ts` - current version is 15";

    expect(latest).toBeGreaterThan(15);
    expect(claimedSchemaVersion(shipped)).toBe(15);
    expect(claimedSchemaVersion(shipped)).not.toBe(latest);
  });

  it("keeps a schema version in CLAUDE.md equal to the registered one", () => {
    const claim = claimedSchemaVersion(readFileSync("CLAUDE.md", "utf8"));

    expect(claim === null || claim === latest).toBe(true);
  });

  it("tells the field skill to bump the file that registers versions", () => {
    const steps = SKILLS.map((path) => dexieStep(readFileSync(path, "utf8")));

    expect(steps[0]).toBe(steps[1]);
    expect(steps[0]).toContain("lib/db-migrations.ts");
    expect(steps[0]).not.toContain("lib/db.ts");
    expect(steps[0]).not.toContain("CLAUDE.md");
  });
});
