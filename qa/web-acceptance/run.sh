#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$PWD"
qa="$root/harness/qa/web-acceptance"
out="$RUNNER_TEMP/dash-acceptance"
export QA_PRIVATE
QA_PRIVATE="$(mktemp -d "$RUNNER_TEMP/dash-private.XXXXXX")"
stage=preflight
server_pid=
backend_attempted=0
cleanup() {
  local rc=$? cleanup_failed=0
  trap - EXIT
  if test -n "$server_pid"; then
    kill -- "-$server_pid" 2>/dev/null || true
  fi
  if test "$backend_attempted" = 1; then
    if ! (cd backend && timeout 90s npm run supabase -- stop --no-backup > "$QA_PRIVATE/stop.log" 2>&1); then
      cleanup_failed=1
    fi
    if ! remaining="$(docker ps -a --filter name=_hnu-dash-backend --format '{{.Names}}')"; then
      cleanup_failed=1
    elif test -n "$remaining"; then
      cleanup_failed=1
    fi
  fi
  rm -f web/.cloud-auth-qa.mjs
  rm -rf "$QA_PRIVATE"
  if test "$cleanup_failed" = 1; then
    echo "FAIL cleanup" | tee -a "$out/stages.txt"
    if test "$rc" = 0; then rc=1; fi
  else
    echo "PASS cleanup" | tee -a "$out/stages.txt"
  fi
  if test "$rc" != 0; then
    echo "FAIL stage: $stage" | tee -a "$out/stages.txt"
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mark() { stage="$1"; echo "START $stage" | tee -a "$out/stages.txt"; }
test "$RUNNER_ENVIRONMENT" = github-hosted
test ! -e backend/supabase/.temp/project-ref
test -z "$(docker ps -a --filter name=_hnu-dash-backend --format '{{.Names}}')"
mkdir -p "$out"/{signed-out,authenticated,operational}
mark install
(cd backend && npm ci --no-audit --no-fund) > "$QA_PRIVATE/backend-install.log" 2>&1
(cd web && npm ci --no-audit --no-fund) > "$QA_PRIVATE/web-install.log" 2>&1
python3 -m venv "$QA_PRIVATE/venv"
py="$QA_PRIVATE/venv/bin/python"
"$py" -m pip install playwright==1.59.0 > "$QA_PRIVATE/pip.log" 2>&1
"$py" -m playwright install --with-deps chromium > "$QA_PRIVATE/browser-install.log" 2>&1
"$py" -m pip freeze > "$out/tool-versions.txt"
(cd backend && ./node_modules/.bin/supabase --version) >> "$out/tool-versions.txt" 2>"$QA_PRIVATE/version.err"
mark disposable-backend
backend_attempted=1
(cd backend && npm run supabase -- start) > "$QA_PRIVATE/start.log" 2>&1
(cd backend && ./node_modules/.bin/supabase status -o json) > "$QA_PRIVATE/status.json" 2>"$QA_PRIVATE/status.err"
export NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
NEXT_PUBLIC_SUPABASE_URL="$(jq -er .API_URL "$QA_PRIVATE/status.json")"
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$(jq -er '.ANON_KEY // .PUBLISHABLE_KEY' "$QA_PRIVATE/status.json")"
case "$NEXT_PUBLIC_SUPABASE_URL" in
  http://127.0.0.1:54321|http://localhost:54321) ;;
  *) exit 1 ;;
esac
test "$(docker exec supabase_db_hnu-dash-backend psql -X -qAt -U postgres -d postgres -c 'select count(*) from supabase_migrations.schema_migrations')" = 17
test "$(docker exec supabase_db_hnu-dash-backend psql -X -qAt -U postgres -d postgres -c 'select count(*) from auth.users')" = 0
echo "PASS 17 migrations; zero initial Auth users" | tee -a "$out/stages.txt"
mark build
(cd web && npm run build) > "$QA_PRIVATE/build.log" 2>&1
mark fixture
cp "$qa/fixture.mjs" web/.cloud-auth-qa.mjs
(cd web && node .cloud-auth-qa.mjs) > "$QA_PRIVATE/fixture.log" 2>&1
mark web-server
(cd web && exec setsid npm run start -- --hostname 127.0.0.1 --port 3100) > "$QA_PRIVATE/web-server.log" 2>&1 &
server_pid=$!
for i in $(seq 1 60); do
  if curl --fail --silent --max-time 2 http://127.0.0.1:3100/login >/dev/null; then break; fi
  sleep 1
done
curl --fail --silent --max-time 2 http://127.0.0.1:3100/login >/dev/null
# Only the structured result files and fixed signed-out screenshots are uploaded.
# Keep even unexpected assertion tracebacks and raw browser output private.
for probe in signed-out authenticated operational; do
  mark "$probe"
  export QA_OUT="$out/$probe"
  "$py" "$qa/$probe.py" > "$QA_PRIVATE/$probe.log" 2>&1
  jq -e 'all(.[]; .result == "PASS")' "$QA_OUT/results.json" >/dev/null
  case "$probe" in signed-out) count=4;; authenticated) count=3;; operational) count=6;; esac
  test "$(jq length "$QA_OUT/results.json")" = "$count"
  jq -c '.[]' "$QA_OUT/results.json"
  grep -E '^Chromium [0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' "$QA_PRIVATE/$probe.log" >> "$out/tool-versions.txt"
  echo "PASS $probe ($count)" | tee -a "$out/stages.txt"
done
stage=complete
