import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CI = readFileSync(".github/workflows/ci.yml", "utf8");

/** One job's text from a workflow file: its `  job:` line up to the next job. */
function workflowJob(workflow: string, job: string): string {
  const start = workflow.indexOf(`\n  ${job}:\n`);
  if (start === -1) return "";
  const body = workflow.slice(start + 1);
  const next = body.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next === -1 ? body : body.slice(0, next + 1);
}

/** The script of a job's first `run: |` block, without its indentation. */
function firstRunScript(job: string): string {
  const lines = job.split("\n");
  const first = lines.findIndex((line) => /^\s+run: \|$/.test(line)) + 1;
  if (first === 0) return "";
  const indent = lines[first].search(/\S/);
  const end = lines.findIndex((line, index) => index > first && line.trim() !== "" && line.search(/\S/) < indent);
  return lines.slice(first, end === -1 ? undefined : end).map((line) => line.slice(indent)).join("\n");
}

// The main-protection ruleset requires "test". Vitest runs in shards and the
// models run beside them, so "test" has to stand for all of it.
describe("the required test check", () => {
  it("should_wait_for_every_unit_shard_and_the_models", () => {
    const gate = workflowJob(CI, "test");

    expect(gate).toMatch(/^ {4}needs: \[unit-shard, models\]$/m);
    // A job skipped because a dependency failed would count as a passed required check.
    expect(gate).toMatch(/^ {4}if: \$\{\{ always\(\) \}\}$/m);
    expect(gate).toContain("UNIT_RESULT: ${{ needs.unit-shard.result }}");
    expect(gate).toContain("MODELS_RESULT: ${{ needs.models.result }}");
  });

  it.each([
    ["success", "success", 0],
    ["failure", "success", 1],
    ["success", "failure", 1],
    ["cancelled", "success", 1],
    ["success", "skipped", 1],
    ["", "", 1],
  ])("should_exit_for_unit_result_%j_and_models_result_%j_with_%i", (unit, models, status) => {
    const script = firstRunScript(workflowJob(CI, "test"));

    expect(script).not.toBe("");
    const run = spawnSync("bash", ["-e", "-c", script], {
      env: { ...process.env, UNIT_RESULT: unit, MODELS_RESULT: models },
    });

    expect(run.status).toBe(status);
  });

  // The slowest model takes as long as the others together, so it gets a
  // runner to itself. Both runs name that one directory, so no model can
  // land in neither run or in both.
  it("should_split_the_models_into_two_runs_that_cover_every_model_once", () => {
    const models = workflowJob(CI, "models");
    const picks = [...models.matchAll(/^ {10}- \{ name: [a-z -]+, pick: (--[a-z]+) \}$/gm)].map((match) => match[1]);

    expect(picks.sort()).toEqual(["--except", "--only"]);
    expect(models).toContain("PICK: ${{ matrix.pick }}");
    expect(models).toMatch(/^ {8}run: bash scripts\/check-models\.sh "\$PICK" docs\/formal\/sync-convergence$/m);
    // One run failing must not cancel the other: both results are wanted.
    expect(models).toMatch(/^ {6}fail-fast: false$/m);
  });

  // The shard total comes from the list's length, so a gap or a list that
  // starts at 2 would leave a shard's files unrun.
  it("should_split_vitest_into_a_complete_set_of_shards", () => {
    const shards = workflowJob(CI, "unit-shard");
    const list = shards.match(/^ {8}shard: \[([\d, ]+)\]$/m)?.[1].split(", ").map(Number) ?? [];

    expect(list.length).toBeGreaterThan(1);
    expect(list).toEqual(list.map((_, index) => index + 1));
    expect(shards).toContain("--shard=${{ matrix.shard }}/${{ strategy.job-total }}");
  });

  // The thresholds describe the whole suite. A shard covers only its own files,
  // so the merged report is the one place they can be enforced.
  it("should_enforce_coverage_thresholds_on_the_merged_report_only", () => {
    const shards = workflowJob(CI, "unit-shard");
    const gate = workflowJob(CI, "test");

    for (const metric of ["statements", "branches", "functions", "lines"]) {
      expect(shards, metric).toContain(`--coverage.thresholds.${metric}=0`);
    }
    expect(gate).toMatch(/^ {8}run: bun run test -- --coverage --merge-reports$/m);
    expect(gate).not.toContain("thresholds.");
  });

  // A merge with a blob missing still passes, so every shard has to hand one over.
  it("should_carry_every_shards_report_to_the_merge", () => {
    const shards = workflowJob(CI, "unit-shard");
    const gate = workflowJob(CI, "test");

    expect(shards).toContain("--reporter=blob");
    expect(shards).toMatch(/name: unit-blob-\$\{\{ matrix\.shard \}\}\n\s+path: \.vitest\/blob\/\n/);
    // .vitest is a hidden folder, which the upload action leaves out by default.
    expect(shards).toContain("include-hidden-files: true");
    expect(shards).toContain("if-no-files-found: error");
    expect(gate).toMatch(/pattern: unit-blob-\*\n\s+path: \.vitest\/blob\n\s+merge-multiple: true\n/);
  });

  it("should_check_the_shard_results_before_merging_their_reports", () => {
    const gate = workflowJob(CI, "test");

    expect(gate.indexOf("UNIT_RESULT:")).toBeGreaterThan(-1);
    expect(gate.indexOf("UNIT_RESULT:")).toBeLessThan(gate.indexOf("--merge-reports"));
  });
});
