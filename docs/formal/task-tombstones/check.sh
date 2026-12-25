#!/usr/bin/env bash
# Model-checks the task tombstone model: every config in this folder, each
# against the result it should give. Prints one line per config and exits 0
# only when every result matches. Two configs run at a time, and the lines
# print in the listed order at the end.
#
# Usage: bash docs/formal/task-tombstones/check.sh
#
# A config expects "holds" (TLC exits 0) or the name of the one rule TLC
# reports broken first (TLC exits 12). TLC's output for each config is kept in
# the folder the last line prints, so a mismatch can be read with /statechart.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
out="$(mktemp -d "${TMPDIR:-/tmp}/task-tombstones.XXXXXX")"

# config:expected result
expectations=(
  "TaskTombstones:holds"
  "Broken-importWritesSecondTable:OneTable"
  "Broken-undoKeepsArchive:OneTable"
  "Broken-reinstateChecksOnlyArchive:OneTable"
  "Broken-configReadEarly:NoComeback"
  "Broken-configReadEarlyLoss:NoLoss"
  "Broken-restoreKeepsTrashRow:OneTable"
  "Broken-pullSkipsTrashGuard:NoComeback"
  "Broken-absoluteTombstone:NewerEditWins"
  "Broken-resurrectSkipsDelete:NoComeback"
  "Broken-reconcileSkipsQueue:NoLoss"
  "Broken-pushSendsStaleWrite:ServerStaysDeleted"
  "Broken-pushSendsStaleDelete:NoLoss"
)

# Checks one "config:expected" entry and writes its result line to $out/CONFIG.line.
check_config() {
  local config="${1%%:*}" expected="${1#*:}"
  local log="$out/$config.out" start status seconds got states verdict
  start=$(date +%s)
  set +e
  bash "$root/scripts/tlc.sh" "$here/TaskTombstones.tla" "$here/$config.cfg" > "$log" 2>&1
  status=$?
  set -e
  seconds=$(( $(date +%s) - start ))

  case "$status" in
    0) got="holds" ;;
    12) got="$(sed -nE 's/^Error: Invariant ([A-Za-z]+) is violated.*/\1/p' "$log" | head -1)" ;;
    *) got="error $status" ;;
  esac
  states="$(sed -nE 's/.* ([0-9]+) distinct states found.*/\1/p' "$log" | tail -1)"

  if [ "$got" = "$expected" ]; then verdict="ok  "; else verdict="FAIL"; fi
  printf '%s %-33s expected %-18s got %-18s %8s states %4ss\n' \
    "$verdict" "$config" "$expected" "$got" "${states:-?}" "$seconds" > "$out/$config.line"
}

# Two configs at a time. check-models.sh runs the other models beside this
# one, and a checker on a large config can hold more than a gigabyte.
export -f check_config
export here root out
printf '%s\0' "${expectations[@]}" | xargs -0 -n 1 -P "${MODEL_CONFIG_JOBS:-2}" "$BASH" -c 'check_config "$1"' _ || true

failures=0
for entry in "${expectations[@]}"; do
  config="${entry%%:*}"
  line="$(cat "$out/$config.line" 2>/dev/null || true)"
  [ -n "$line" ] || line="FAIL $config did not report a result"
  printf '%s\n' "$line"
  [ "${line%% *}" = "ok" ] || failures=$((failures + 1))
done

echo "TLC output: $out"
if [ "$failures" -gt 0 ]; then
  echo "$failures config(s) did not match. Read each one's output with /statechart." >&2
  exit 1
fi
