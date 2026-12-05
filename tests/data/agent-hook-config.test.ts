import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CONFIGS = [".claude/settings.json", ".codex/hooks.json"];
const SHARED_HOOK = /^\.claude\/hooks\/[\w.-]+\.sh$/;

/**
 * The script a hook command runs, if it runs one.
 * Quotes are part of the command text, not of the path.
 */
export function hookScript(command: string): string | null {
  const match = /(?:^|\s)'?("?)(\/?[^\s'"]+\.sh)\1/.exec(command);
  return match?.[2] ?? null;
}

/** What is wrong with a hook command. Empty means it runs the one shared script. */
export function hookCommandProblems(command: string): string[] {
  const script = hookScript(command);
  if (!script) return [];
  if (SHARED_HOOK.test(script) && existsSync(script)) return [];
  return [
    `Run the shared script with a relative path, for example \`bash .claude/hooks/no-main-commits.sh\`. ` +
      `A second copy or a machine path (\`${script}\`) is how the main-commit guard had to be fixed twice.`,
  ];
}

function commandsIn(configPath: string): string[] {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "command" && typeof value === "string") found.push(value);
      else walk(value);
    }
  };
  walk(JSON.parse(readFileSync(configPath, "utf8")));
  return found;
}

describe("agent hook commands", () => {
  it("rejects the machine path .codex/hooks.json shipped", () => {
    const shipped =
      "bash '/Users/vinnycarpenter/Projects/GSD/gsd-taskmanager/.codex/hooks/no-main-commits.sh'";

    expect(hookCommandProblems(shipped)[0]).toContain(".claude/hooks/no-main-commits.sh");
  });

  it("accepts the shared relative path", () => {
    expect(hookCommandProblems("bash .claude/hooks/no-main-commits.sh")).toEqual([]);
  });

  it.each(CONFIGS)("%s runs the shared scripts and no machine path", (configPath) => {
    const problems = commandsIn(configPath).flatMap(hookCommandProblems);

    expect(problems).toEqual([]);
  });

  it("keeps a single copy of each guard script", () => {
    const shared = readdirSync(".claude/hooks").filter((name) => name.endsWith(".sh"));
    const duplicateDir = existsSync(".codex/hooks")
      ? readdirSync(".codex/hooks").filter((name) => name.endsWith(".sh"))
      : [];

    expect(shared.length).toBeGreaterThan(0);
    expect(duplicateDir).toEqual([]);
  });
});
