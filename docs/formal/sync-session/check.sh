#!/usr/bin/env bash
# Runs every sync-session config through scripts/tlc.sh and compares each
# result to the outcome it expects. Prints one line per config and exits 0
# only when every result matches. Two configs run at a time, and the lines
# print in the listed order at the end.
#
# Usage: bash docs/formal/sync-session/check.sh
#
# A mismatch keeps TLC's output and prints where it is. A "pass" expectation
# means TLC found no error. Any other expectation names the invariant that
# must break first.
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
spec="$here/SyncSession.tla"
# shellcheck source=../run-configs.sh
. "$here/../run-configs.sh"

# config | expected outcome | why
expectations=(
  "SyncSession.cfg|pass|the code today"
  "BrokenPullFence.cfg|DeviceHoldsOnlyTheSignedInAccount|broken: pull without the fence"
  "BrokenSignInGuard.cfg|DeviceHoldsOnlyTheSignedInAccount|broken: sign-in without the owner check"
  "BrokenPushPrincipal.cfg|NoRecordInAnotherAccount|broken: push without the principal check"
  "BrokenPushQueueFence.cfg|NoRecordInAnotherAccount|broken: push reads the queue without the fence"
  "BrokenSignOutRead.cfg|NoRecordInAnotherAccount|broken: sign-out reads sync_config early"
  "BrokenSettingsWrite.cfg|NoRecordInAnotherAccount|broken: Settings writes a stale sync_config"
  "BrokenPopulate.cfg|NoRecordInAnotherAccount|broken: populate runs after sign-in commits"
)

out_dir="$(mktemp -d "${TMPDIR:-/tmp}/sync-session-check.XXXXXX")"
keep_output=0
cleanup() {
  if [ "$keep_output" -eq 0 ]; then rm -rf "$out_dir"; fi
}
trap cleanup EXIT

outcome_of() {
  local log="$1"
  local broken
  broken="$(sed -n 's/^Error: Invariant \([A-Za-z0-9_]*\) is violated.*/\1/p' "$log" | head -n 1)"
  if [ -n "$broken" ]; then
    printf '%s' "$broken"
  elif grep -q "^Error: Deadlock reached" "$log"; then
    printf 'deadlock'
  elif grep -q "^Model checking completed. No error has been found." "$log"; then
    printf 'pass'
  else
    printf 'tlc-error'
  fi
}

states_of() {
  sed -n 's/.* \([0-9]*\) distinct states found.*/\1/p' "$1" | tail -n 1
}

# Checks one "config|expected|why" row and writes its result line to $out_dir/CONFIG.line.
check_config() {
  local config expected why log start got elapsed states status
  IFS='|' read -r config expected why <<<"$1"
  log="$out_dir/${config%.cfg}.out"
  start=$SECONDS
  bash "$repo/scripts/tlc.sh" "$spec" "$here/$config" >"$log" 2>&1
  got="$(outcome_of "$log")"
  elapsed=$((SECONDS - start))
  states="$(states_of "$log")"
  if [ "$got" = "$expected" ]; then status="ok"; else status="MISMATCH"; fi
  printf '%-8s %-24s expected %-34s got %-34s %8s states %3ss  (%s)\n' \
    "$status" "$config" "$expected" "$got" "${states:-?}" "$elapsed" "$why" >"$out_dir/${config%.cfg}.line"
}

export -f outcome_of states_of
export here repo spec out_dir
run_configs_parallel "${expectations[@]}"

keys=()
for row in "${expectations[@]}"; do
  config="${row%%|*}"
  keys+=("${config%.cfg}")
done
print_config_results "$out_dir" MISMATCH "${keys[@]}"
failures="$PRINT_CONFIG_FAILURES"
if [ "$failures" -gt 0 ]; then keep_output=1; fi

if [ "$failures" -gt 0 ]; then
  echo "check.sh: $failures config(s) did not match. TLC output is in $out_dir"
  exit 1
fi
echo "check.sh: every config matched"
