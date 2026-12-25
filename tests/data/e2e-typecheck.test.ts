import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = resolve(__dirname, "../..");

function read(path: string): string {
  return readFileSync(resolve(REPO, path), "utf8");
}

describe("e2e typecheck", () => {
  // Playwright specs must not see Vitest globals, so they stay out of
  // tsconfig.tests.json. They still need a program of their own, or a type
  // error in tests/e2e ships unnoticed.
  it("keeps Playwright specs out of the Vitest program and in their own", () => {
    const testsConfig = JSON.parse(read("tsconfig.tests.json")) as { exclude?: string[] };
    const e2eConfig = JSON.parse(read("tsconfig.e2e.json")) as {
      compilerOptions?: { types?: string[] };
      include?: string[];
    };
    const packageJson = JSON.parse(read("package.json")) as { scripts?: Record<string, string> };
    const ci = read(".github/workflows/ci.yml");
    const typecheckJob = ci.slice(ci.indexOf("\n  typecheck:\n"), ci.indexOf("\n  lint:\n"));

    expect(testsConfig.exclude).toContain("tests/e2e");
    expect(e2eConfig.include).toEqual(expect.arrayContaining([
      "playwright.config.ts",
      "playwright.export.config.ts",
      "tests/e2e/**/*.ts",
    ]));
    expect(e2eConfig.compilerOptions?.types).toEqual(["node"]);
    expect(packageJson.scripts?.["typecheck:e2e"]).toContain("tsconfig.e2e.json");
    expect(typecheckJob).toContain("bun run typecheck:e2e");
  });

  it("typechecks the Playwright specs", () => {
    const result = spawnSync("bun", ["run", "typecheck:e2e"], {
      cwd: REPO,
      encoding: "utf8",
    });

    expect(result.status, result.stdout + result.stderr).toBe(0);
  });
});
