import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = join(__dirname, "../..");
const claudeSkills = join(repoRoot, ".claude/skills");
const agentsSkills = join(repoRoot, ".agents/skills");

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function skillDescription(skillMd: string): string {
  const match = /^---\n[\s\S]*?^description:\s*(.+)$/m.exec(skillMd);
  if (!match) throw new Error("SKILL.md is missing a description");
  return match[1].trim();
}

function verifyStarSkillDirs(skillsRoot: string): string[] {
  if (!existsSync(skillsRoot)) return [];
  return readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("verify-"))
    .map((entry) => entry.name)
    .sort();
}

describe("verify skill routing", () => {
  const verifySkill = read(join(claudeSkills, "verify/SKILL.md"));
  const specialized = verifyStarSkillDirs(claudeSkills);

  it("finds the specialized verify-* skills the entry skill routes to", () => {
    expect(specialized.length).toBeGreaterThan(0);
    for (const name of specialized) {
      expect(existsSync(join(claudeSkills, name, "SKILL.md"))).toBe(true);
    }
  });

  it("does not keep a second routing table that can drift from those descriptions", () => {
    expect(verifySkill).not.toMatch(/^\| The change touches \|/m);
    expect(verifySkill).not.toContain("When this table and a description disagree");
    expect(verifySkill).not.toContain("fix the table");
  });

  it("routes from each specialized skill description as the source of truth", () => {
    expect(verifySkill).toContain(".claude/skills/verify-*/SKILL.md");
    expect(verifySkill).toMatch(/description/i);
  });

  it("does not copy file paths that a specialized description already lists", () => {
    for (const name of specialized) {
      const description = skillDescription(read(join(claudeSkills, name, "SKILL.md")));
      const paths = description.match(/(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]+/g) ?? [];
      for (const path of paths) {
        expect(verifySkill, `${name} path ${path} is duplicated in verify/SKILL.md`).not.toContain(path);
      }
    }
  });
});

describe("verify skill mirrors", () => {
  // .agents copies are optional, and a copy's body can differ (local script
  // paths). The description is the routing contract, so that is what must match.
  it("matches .claude descriptions for the verify skills that have a .agents copy", () => {
    const names = ["verify", ...verifyStarSkillDirs(claudeSkills)];
    const mirrored: string[] = [];
    const unmirrored: string[] = [];

    for (const name of names) {
      const agentsSkill = join(agentsSkills, name, "SKILL.md");
      if (!existsSync(agentsSkill)) {
        unmirrored.push(name);
        continue;
      }
      mirrored.push(name);
      const claudeSkill = join(claudeSkills, name, "SKILL.md");
      expect(existsSync(claudeSkill), `${name} exists in .agents but not .claude`).toBe(true);
      expect(skillDescription(read(agentsSkill)), name).toBe(skillDescription(read(claudeSkill)));
    }

    expect(mirrored).toEqual(["verify-frontend-change"]);
    expect(unmirrored).toEqual(names.filter((name) => name !== "verify-frontend-change"));
  });
});
