/** One job's text from a workflow file: its `  job:` line up to the next job. */
export function workflowJob(workflow: string, job: string): string {
  const start = workflow.indexOf(`\n  ${job}:\n`);
  if (start === -1) return "";
  const body = workflow.slice(start + 1);
  const next = body.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next === -1 ? body : body.slice(0, next + 1);
}

/** The script of a job's first `run: |` block, without its indentation. */
export function firstRunScript(job: string): string {
  const lines = job.split("\n");
  const first = lines.findIndex((line) => /^\s+run: \|$/.test(line)) + 1;
  if (first === 0) return "";
  const indent = lines[first].search(/\S/);
  const end = lines.findIndex((line, index) => index > first && line.trim() !== "" && line.search(/\S/) < indent);
  return lines.slice(first, end === -1 ? undefined : end).map((line) => line.slice(indent)).join("\n");
}

/** The script of the named step's `run: |` block in a job. */
export function stepRunScript(job: string, step: string): string {
  const start = job.indexOf(`- name: ${step}\n`);
  return start === -1 ? "" : firstRunScript(job.slice(start));
}
