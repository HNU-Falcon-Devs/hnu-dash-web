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
fixture_path="$root/web/.cloud-auth-qa.mjs"
source "$qa/cleanup.sh"
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mark() { stage="$1"; echo "START $stage" | tee -a "$out/stages.txt"; }
test "$RUNNER_ENVIRONMENT" = github-hosted
port_free
test ! -e "$fixture_path" && test ! -L "$fixture_path"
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
# Match the full pinned migration version inventory, not just a count.
expected_migrations='20261106122400
20261108150500
20261108150600
20261123110600
20261124061908
20261124152537
20261124154829
20261127054432
20261127105700
20261127165303
20261127182700
20261127182800
20261130001200
20261201110000
20261204083403
20261205120000
20261205133800
20261207101416
20261207123000
20261208143925
20261209051902
20261209122246'
test "$(find backend/supabase/migrations -maxdepth 1 -name '*.sql' -printf '%f\n' | cut -d_ -f1 | LC_ALL=C sort)" = "$expected_migrations"
test "$(docker exec supabase_db_hnu-dash-backend psql -X -qAt -U postgres -d postgres -c 'select version from supabase_migrations.schema_migrations order by version')" = "$expected_migrations"
test "$(docker exec supabase_db_hnu-dash-backend psql -X -qAt -U postgres -d postgres -c 'select count(*) from auth.users')" = 0
echo "PASS 22 exact migrations; zero initial Auth users" | tee -a "$out/stages.txt"
mark build
(cd web && npm run build) > "$QA_PRIVATE/build.log" 2>&1
mark fixture
cp "$qa/fixture.mjs" "$fixture_path"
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
  # Probe files contain only fixed labels, typed observations and stage codes.
  # Preserve nonzero exit and emit sanitized partial receipts before cleanup.
  probe_rc=0
  "$py" "$qa/$probe.py" > "$QA_PRIVATE/$probe.log" 2>&1 || probe_rc=$?
  if test -f "$QA_OUT/results.json"; then
    jq -c '.[]' "$QA_OUT/results.json"
  fi
  if test "$probe_rc" != 0; then
    grep -E '^Chromium [0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' "$QA_PRIVATE/$probe.log" >> "$out/tool-versions.txt" || true
    exit "$probe_rc"
  fi
  jq -e 'all(.[]; .result == "PASS")' "$QA_OUT/results.json" >/dev/null
  case "$probe" in signed-out) count=4;; authenticated) count=3;; operational) count=18;; esac
  test "$(jq length "$QA_OUT/results.json")" = "$count"
  case "$probe" in
    signed-out) jq -e 'map(.scenario) == ["desktop-light","desktop-dark","compact-light","compact-dark"]' "$QA_OUT/results.json" >/dev/null ;;
    authenticated) jq -e 'map(.scenario) == ["anonymous","head","ordinary"]' "$QA_OUT/results.json" >/dev/null ;;
  esac
  if test "$probe" = operational; then
    jq -e --argjson expected '["no preexisting event","one persisted A2 draft with exact audience and Manila schedule","one checkpoint with exact required rule and rate","Head reload shows persisted checkpoint","ordinary direct event route denied","draft remains unfrozen and unopened","G01 unenrolled unavailable","G02 enrolled default","G03 grace changed and persisted","G04 stale different value denied","G05 stale preview denied","G06 renewed confirmation and freeze","G07 frozen configuration denied","A01 ordinary and foreign scope denied","A02 revoked assignment denied","F02 same preparation completion and refreshed accounting","F03 immediate finalized header and persisted reload","P01 atomic publication and elapsed deadline"]' 'map(.scenario) == $expected' "$QA_OUT/results.json" >/dev/null
  fi
  grep -E '^Chromium [0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' "$QA_PRIVATE/$probe.log" >> "$out/tool-versions.txt"
  echo "PASS $probe ($count)" | tee -a "$out/stages.txt"
done
stage=complete
