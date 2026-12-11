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
mark student-fixture
(cd web && node .cloud-auth-qa.mjs student) > "$QA_PRIVATE/student-fixture.log" 2>&1
mark student
export QA_OUT="$out/student"
mkdir -p "$QA_OUT"
student_rc=0
"$py" "$qa/student.py" > "$QA_PRIVATE/student.log" 2>&1 || student_rc=$?
receipt_rc=0
if test -f "$QA_OUT/results.json"; then
  # Fixed schema and key allowlist; quarantine invalid output, never upload it.
  jq -e 'def bounded_int($lo;$hi): type=="number" and floor==. and . >= $lo and . <= $hi;
    def network_event:
      type=="object" and (keys|sort)==["abort_state","context","detail","endpoint","expected","kind","method","stage","substage"] and
      (.kind|bounded_int(1;3)) and (.stage|bounded_int(1;23)) and (.substage|bounded_int(0;999999)) and
      (.context|bounded_int(0;8)) and (.method|bounded_int(0;7)) and (.endpoint|bounded_int(0;12)) and
      (.expected|bounded_int(0;2)) and (.abort_state|bounded_int(0;3)) and
      (if .kind==2 then (.detail|bounded_int(500;600))
       else .method==1 and (.detail|bounded_int(0;8)) and .expected==(if .kind==3 then 1 else 0 end) end);
    def network_receipt:
      type=="object" and (keys|sort)==["abort_state","events","observer_error","overflow","total","unexpected_count"] and
      (.total|bounded_int(0;65535)) and (.unexpected_count|bounded_int(0;65535)) and
      (.overflow|type=="boolean") and (.observer_error|type=="boolean") and (.abort_state|bounded_int(0;3)) and
      (.events|type=="array" and length<=16 and all(.[];network_event)) and
      .overflow==(.total>16) and .unexpected_count<=.total and
      (.events|length)==([.total,16]|min) and
      (if .observer_error then true else all(.events[]; .expected!=2) end) and
      (if .overflow then .unexpected_count>=([.events[]|select(.kind!=3)]|length)
       else .unexpected_count==([.events[]|select(.kind!=3)]|length) end);
    type=="array" and length==22 and map(.scenario)==[range(1;23)|"S"+(if .<10 then "0" else "" end)+(tostring)] and all(.[]; (keys|sort)==["observed","result","scenario"] and (.result=="PASS" or .result=="FAIL" or .result=="NOT_RUN") and (.observed|type=="object") and all(.observed|del(.network)|to_entries[]; (.key|IN("accepted","artificial_clock","assessment_centavos","bounded_empty","clock_restored","compact_width","conflicts","deadline_denied","decisions","denials","denied","desktop_width","effective_centavos","empty","exact_replay","exception_kind","exceptions","excess_centavos","finalized","forwarded_posts","history_count","invalid_denied","keyboard","linked","locked","management","no_leak","optional_accepted","ordered","original_centavos","overflow","own_count","own_officer","posts","recorded_centavos","redirects","required","restored","retained_exact","revision","rows","settlement_denied","stale_dispatched","storage_cleared","substage","unchanged","unlocked")) and ((.value|type)=="boolean" or (.value|type)=="number")) and
      (if .scenario=="S22" then (.observed.network|network_receipt) and
        (if .result=="PASS" then (.observed.network|.unexpected_count==0 and (.overflow|not) and (.observer_error|not)) else true end)
       else (.observed|has("network")|not) end))' "$QA_OUT/results.json" >/dev/null || receipt_rc=$?
  if test "$receipt_rc" = 0; then
    jq -c '.[]' "$QA_OUT/results.json"
  else
    mv "$QA_OUT/results.json" "$QA_PRIVATE/student-invalid-results.json"
  fi
else
  receipt_rc=1
fi
if test "$student_rc" != 0; then exit "$student_rc"; fi
test "$receipt_rc" = 0
jq -e 'length==22 and all(.[]; .result=="PASS")' "$QA_OUT/results.json" >/dev/null
grep -E '^Chromium [0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' "$QA_PRIVATE/student.log" >> "$out/tool-versions.txt"
echo "PASS student (22)" | tee -a "$out/stages.txt"
stage=complete
