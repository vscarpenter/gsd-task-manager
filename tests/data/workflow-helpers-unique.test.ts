import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HELPERS = ["workflowJob", "firstRunScript", "stepRunScript"] as const;

function helperDefinitions(): Record<(typeof HELPERS)[number], string[]> {
  const found = Object.fromEntries(HELPERS.map((name) => [name, [] as string[]])) as Record<
    (typeof HELPERS)[number],
    string[]
  >;

  for (const name of readdirSync("tests/data")) {
    if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
    const text = readFileSync(join("tests/data", name), "utf8");
    for (const helper of HELPERS) {
      if (new RegExp(`(?:export )?function ${helper}\\(`).test(text)) found[helper].push(name);
    }
  }

  for (const name of readdirSync("tests/data")) {
    if (!name.endsWith(".test.ts")) continue;
    const text = readFileSync(join("tests/data", name), "utf8");
    for (const helper of HELPERS) {
      if (new RegExp(`function ${helper}\\(`).test(text)) found[helper].push(name);
    }
  }

  return found;
}

describe("CI workflow test helpers", () => {
  it("defines workflowJob, firstRunScript, and stepRunScript only in workflow-job.ts", () => {
    expect(helperDefinitions()).toEqual({
      workflowJob: ["workflow-job.ts"],
      firstRunScript: ["workflow-job.ts"],
      stepRunScript: ["workflow-job.ts"],
    });
  });
});
