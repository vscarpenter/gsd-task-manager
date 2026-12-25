#!/usr/bin/env bash
# Shared runner for the formal models that check two configs at a time.
# A model's check.sh defines check_config, then sources this file.
#
# Two configs run at a time because check-models.sh runs the other models
# beside this one, and a checker on a large config can hold more than a
# gigabyte. Lines print in the listed order after every config finishes.
# A checker that dies writes no .line file; that counts as a failure.

# run_configs_parallel ENTRY...
# Each ENTRY is passed to check_config.
run_configs_parallel() {
  export -f check_config
  printf '%s\0' "$@" | xargs -0 -n 1 -P 2 "$BASH" -c 'check_config "$1"' _ || true
}

# print_config_results OUT_DIR FAIL_WORD KEY...
# Prints OUT_DIR/KEY.line, or "FAIL_WORD KEY did not report a result".
# Sets PRINT_CONFIG_FAILURES to the number of lines that did not start with ok.
print_config_results() {
  local out_dir="$1" fail_word="$2"
  shift 2
  local key line
  PRINT_CONFIG_FAILURES=0
  for key in "$@"; do
    line="$(cat "$out_dir/$key.line" 2>/dev/null || true)"
    [ -n "$line" ] || line="$fail_word $key did not report a result"
    printf '%s\n' "$line"
    [ "${line%% *}" = "ok" ] || PRINT_CONFIG_FAILURES=$((PRINT_CONFIG_FAILURES + 1))
  done
}
