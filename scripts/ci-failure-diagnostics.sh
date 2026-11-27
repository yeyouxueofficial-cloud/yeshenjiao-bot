#!/usr/bin/env bash
# Re-run CI checks independently and preserve each command's output as an artifact.
set +e
OUT="ci-diagnostics"
mkdir -p "$OUT"
: > "$OUT/results.tsv"

run_check() {
  local label="$1"
  shift
  local key status
  key="$(printf '%s' "$label" | tr ' /' '__' | tr -cd '[:alnum:]_.-')"
  printf 'Running: %s\n' "$label"
  "$@" > "$OUT/$key.log" 2>&1
  status=$?
  printf '%s\t%s\n' "$label" "$status" >> "$OUT/results.tsv"
  printf 'Finished: %s (exit %s)\n' "$label" "$status"
}

run_check "npm install" npm install
run_check "npm audit" npm audit --audit-level=high
run_check "node check register commands" node --check scripts/register-commands.mjs
run_check "node check src index" node --check src/index.js
run_check "node check src discord" node --check src/discord.js
run_check "node check src security" node --check src/security.js
run_check "node check src moderation" node --check src/moderation.js
run_check "node check src preflight" node --check src/preflight.js
run_check "node check scripts preflight" node --check scripts/preflight.mjs
run_check "node check src admin" node --check src/admin.js
run_check "node check src dashboard" node --check src/dashboard.js
run_check "node check src public site" node --check src/public-site.js
run_check "dashboard build check" node scripts/check-dashboard.mjs
run_check "dashboard inline syntax" node --check /tmp/yeshenjiao-dashboard-inline.js
run_check "migration checks" python3 scripts/check-migrations.py
run_check "node test suite" npm test

{
  echo "# CI failure reproduction"
  echo
  echo "Each check was rerun independently after the original CI job failed."
  echo
  echo "| Check | Exit code |"
  echo "|---|---:|"
  awk -F '\t' '{ printf "| %s | %s |\n", $1, $2 }' "$OUT/results.tsv"
} > "$OUT/SUMMARY.md"

# Make the diagnosis visible in the workflow UI even when artifact retrieval is unavailable.
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  cat "$OUT/SUMMARY.md" >> "$GITHUB_STEP_SUMMARY"
fi
