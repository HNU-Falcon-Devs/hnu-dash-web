# Shared teardown for the owned runner-local QA resources.
# A zombie cannot hold a listening socket; wait reaps our direct child.
web_alive() {
  local processes
  processes="$(ps -eo pid=,pgid=,stat=)" || return 2
  awk -v id="$server_pid" '($1 == id || $2 == id) && $3 !~ /^Z/ {live=1} END {exit !live}' <<< "$processes"
}

port_free() {
  local listeners
  listeners="$(ss -H -ltn 'sport = :3100')" || return 2
  test -z "$listeners"
}

stop_web() {
  local state i signal
  for ((i=0; i<25; i++)); do
    if web_alive; then
      # The direct child may not have entered its new session yet.
      # Only signal our child and its dedicated process group.
      signal=TERM
      if ((i>=10)); then signal=KILL; fi
      kill -s "$signal" -- "-$server_pid" 2>/dev/null || true
      kill -s "$signal" -- "$server_pid" 2>/dev/null || true
      sleep 0.2
    else
      state=$?
      if ((state != 1)); then return 1; fi
      wait "$server_pid" 2>/dev/null || true
      port_free
      return $?
    fi
  done
  return 1
}

cleanup() {
  local rc=$? cleanup_failed=0 remaining
  trap - EXIT
  if test -n "$server_pid"; then
    if stop_web; then
      echo "PASS Web process settled and port released" | tee -a "$out/stages.txt" || cleanup_failed=1
    else
      echo "FAIL Web process settlement or port release" | tee -a "$out/stages.txt" || true
      cleanup_failed=1
    fi
  fi
  if test "$backend_attempted" = 1; then
    if ! (cd backend && timeout 90s npm run supabase -- stop --no-backup > "$QA_PRIVATE/stop.log" 2>&1); then
      cleanup_failed=1
    fi
    if ! remaining="$(docker ps -a --filter name=_hnu-dash-backend --format '{{.Names}}')" || test -n "$remaining"; then
      cleanup_failed=1
    else
      echo "PASS Backend project containers absent" | tee -a "$out/stages.txt" || cleanup_failed=1
    fi
  fi
  if ! rm -f -- "$fixture_path" || test -e "$fixture_path" || test -L "$fixture_path"; then
    echo "FAIL temporary fixture removal" | tee -a "$out/stages.txt" || true
    cleanup_failed=1
  fi
  if ! rm -rf -- "$QA_PRIVATE" || test -e "$QA_PRIVATE" || test -L "$QA_PRIVATE"; then
    echo "FAIL private directory removal" | tee -a "$out/stages.txt" || true
    cleanup_failed=1
  fi
  if test "$cleanup_failed" = 1; then
    echo "FAIL cleanup" | tee -a "$out/stages.txt" || true
    if test "$rc" = 0; then rc=1; fi
  else
    echo "PASS private directory and temporary fixture absent" | tee -a "$out/stages.txt" || cleanup_failed=1
    if ! echo "PASS cleanup" | tee -a "$out/stages.txt"; then cleanup_failed=1; fi
    if test "$cleanup_failed" = 1 && test "$rc" = 0; then rc=1; fi
  fi
  if test "$rc" != 0; then
    echo "FAIL stage: $stage (exit $rc)" | tee -a "$out/stages.txt" || true
  fi
  exit "$rc"
}
