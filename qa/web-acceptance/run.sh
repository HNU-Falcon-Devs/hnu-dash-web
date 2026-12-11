#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$PWD"
qa="$root/harness/qa/web-acceptance"
out="$RUNNER_TEMP/dash-acceptance"
stage=preflight
server_pid=
backend_attempted=0
fixture_path="$root/web/.cloud-auth-qa.mjs"
source "$qa/cleanup.sh"
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$GITHUB_REPOSITORY" = HNU-Falcon-Devs/hnu-dash-web
test "$GITHUB_EVENT_NAME:$GITHUB_REF" = workflow_dispatch:refs/heads/main
# Refuse preexisting resources before installing the trap that owns teardown.
port_free
test ! -e "$fixture_path"
test ! -L "$fixture_path"
test ! -e backend/supabase/.temp/project-ref
test ! -L backend/supabase/.temp/project-ref
existing="$(docker ps -a --filter name=_hnu-dash-backend --format '{{.Names}}')"
test -z "$existing"
[[ "$QA_JOB_STARTED" =~ ^[0-9]{1,12}$ ]]
# Start clock was recorded before checkout. Conservative soft cutoff at 20 min,
# allowing 5 min less runner initialization for TERM grace, cleanup and upload.
# Per-phase limits never extend the shared cutoff.
soft_cutoff=$((QA_JOB_STARTED+1200))
phase_limit=$((QA_JOB_STARTED+600))
clock_seconds() { awk '{print int($1)}' /proc/uptime; }
remaining() {
  local end="$phase_limit" now left
  if ((soft_cutoff<end)); then end="$soft_cutoff"; fi
  now="$(clock_seconds)"
  left=$((end-now))
  if ((left<=0)); then return 124; fi
  printf '%s\n' "$left"
}
bounded() {
  local seconds
  seconds="$(remaining)" || return 124
  timeout --signal=TERM --kill-after=25s "${seconds}s" "$@"
}
phase() {
  phase_limit=$(( $(clock_seconds) + $1 ))
  if ((phase_limit>soft_cutoff)); then phase_limit="$soft_cutoff"; fi
  remaining >/dev/null
}
resource_check() {
  local disk workspace mem
  disk="$(df -Pm "$RUNNER_TEMP" | awk 'NR==2 {print $4}')"
  workspace="$(df -Pm "$root" | awk 'NR==2 {print $4}')"
  mem="$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)"
  [[ "$disk" =~ ^[0-9]+$ && "$workspace" =~ ^[0-9]+$ && "$mem" =~ ^[0-9]+$ ]]
  echo "Resources MiB temp=$disk workspace=$workspace memory=$mem" | tee -a "$out/stages.txt"
  ((disk>=8192 && workspace>=8192 && mem>=2048))
}
export QA_PRIVATE
QA_PRIVATE="$(mktemp -d "$RUNNER_TEMP/dash-private.XXXXXX")"
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mark() { stage="$1"; echo "START $stage" | tee -a "$out/stages.txt"; }
mkdir -p "$out"/{signed-out,authenticated,operational,review}
# Later stages are explicitly NOT_RUN if a retained probe or fixture fails.
python3 "$qa/review.py" --not-run > "$QA_PRIVATE/review-not-run.json"
python3 "$qa/review.py" --validate "$QA_PRIVATE/review-not-run.json"
mv "$QA_PRIVATE/review-not-run.json" "$out/review/results.json"
remaining >/dev/null
resource_check
mark install
(cd backend && bounded npm ci --no-audit --no-fund) > "$QA_PRIVATE/backend-install.log" 2>&1
(cd web && bounded npm ci --no-audit --no-fund) > "$QA_PRIVATE/web-install.log" 2>&1
bounded python3 -m venv "$QA_PRIVATE/venv"
py="$QA_PRIVATE/venv/bin/python"
bounded "$py" -m pip install playwright==1.59.0 > "$QA_PRIVATE/pip.log" 2>&1
bounded "$py" -m playwright install --with-deps chromium > "$QA_PRIVATE/browser-install.log" 2>&1
"$py" -m pip freeze > "$out/tool-versions.txt"
(cd backend && ./node_modules/.bin/supabase --version) >> "$out/tool-versions.txt" 2>"$QA_PRIVATE/version.err"
mark disposable-backend
resource_check
remaining >/dev/null
backend_attempted=1
(cd backend && bounded npm run supabase -- start) > "$QA_PRIVATE/start.log" 2>&1
(cd backend && bounded ./node_modules/.bin/supabase status -o json) > "$QA_PRIVATE/status.json" 2>"$QA_PRIVATE/status.err"
export NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
NEXT_PUBLIC_SUPABASE_URL="$(jq -er .API_URL "$QA_PRIVATE/status.json")"
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$(jq -er '.ANON_KEY // .PUBLISHABLE_KEY' "$QA_PRIVATE/status.json")"
case "$NEXT_PUBLIC_SUPABASE_URL" in
  http://127.0.0.1:54321|http://localhost:54321) ;;
  *) exit 1 ;;
esac
# Exact filename inventory at the pinned Backend tree and applied version ledger.
expected_files='20261106122400_student_event_foundation.sql
20261108150500_event_staff_and_activation.sql
20261108150600_online_scan_ingestion.sql
20261123110600_checkpoint_coverage.sql
20261124061908_attendance_finalization.sql
20261124152537_offline_evidence.sql
20261124154829_offline_reconciliation.sql
20261127054432_optimize_checkpoint_coverage.sql
20261127105700_verified_org_membership.sql
20261127165303_offline_first_foundation.sql
20261127182700_offline_first_evidence.sql
20261127182800_offline_first_finalization.sql
20261130001200_offline_first_entry.sql
20261201110000_legacy_event_guard_cold_invocation.sql
20261204083403_institutional_student_identity.sql
20261205120000_delegated_staff_authority.sql
20261205133800_attendance_obligations.sql
20261207101416_attendance_publication.sql
20261207123000_attendance_disputes.sql
20261208143925_attendance_lock_clearance.sql
20261209051902_attendance_settlement.sql
20261209122246_attendance_audit_reporting.sql
20261211134000_a42_consumer_reads.sql'
expected_migrations="$(printf '%s\n' "$expected_files" | cut -d_ -f1)"
test "$(find backend/supabase/migrations -maxdepth 1 -name '*.sql' -printf '%f\n' | LC_ALL=C sort)" = "$expected_files"
test "$(bounded docker exec supabase_db_hnu-dash-backend psql -X -qAt -U postgres -d postgres -c 'select version from supabase_migrations.schema_migrations order by version')" = "$expected_migrations"
test "$(bounded docker exec supabase_db_hnu-dash-backend psql -X -qAt -U postgres -d postgres -c 'select count(*) from auth.users')" = 0
test "$(bounded docker exec supabase_db_hnu-dash-backend psql -X -qAt -U postgres -d postgres -c 'select (select count(*) from offline_b1_private.a4_enabled_organizations)+(select count(*) from offline_b1_private.a2_enabled_organizations)+(select count(*) from offline_b1_private.entry_enabled_organizations)')" = 0
printf 'Migration inventory:\n%s\n' "$expected_files" >> "$out/revision.txt"
echo "PASS 23 exact migrations; zero initial Auth users; default gates empty" | tee -a "$out/stages.txt"
mark build
(cd web && bounded npm run build) > "$QA_PRIVATE/build.log" 2>&1
mark fixture
cp "$qa/fixture.mjs" "$fixture_path"
(cd web && bounded node .cloud-auth-qa.mjs) > "$QA_PRIVATE/fixture.log" 2>&1
mark web-server
(cd web && exec setsid npm run start -- --hostname 127.0.0.1 --port 3100) > "$QA_PRIVATE/web-server.log" 2>&1 &
server_pid=$!
for i in $(seq 1 60); do
  remaining >/dev/null
  if curl --fail --silent --max-time 2 http://127.0.0.1:3100/login >/dev/null; then break; fi
  sleep 1
done
curl --fail --silent --max-time 2 http://127.0.0.1:3100/login >/dev/null
remaining >/dev/null
phase 300
# Only the structured result files and fixed signed-out screenshots are uploaded.
# Keep even unexpected assertion tracebacks and raw browser output private.
for probe in signed-out authenticated operational; do
  mark "$probe"
  export QA_OUT="$out/$probe"
  # Probe files contain only fixed labels, typed observations and stage codes.
  # Preserve nonzero exit and emit sanitized partial receipts before cleanup.
  probe_rc=0
  bounded "$py" "$qa/$probe.py" > "$QA_PRIVATE/$probe.log" 2>&1 || probe_rc=$?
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
(cd web && bounded node .cloud-auth-qa.mjs student) > "$QA_PRIVATE/student-fixture.log" 2>&1
mark student
export QA_OUT="$out/student"
mkdir -p "$QA_OUT"
student_rc=0
bounded "$py" "$qa/student.py" > "$QA_PRIVATE/student.log" 2>&1 || student_rc=$?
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
# Only after all 47 existing receipts have passed.
phase 420
mark review-fixture
(cd web && bounded node .cloud-auth-qa.mjs review) > "$QA_PRIVATE/review-fixture.log" 2>&1
mark review
export QA_REVIEW_DEADLINE="$phase_limit"
rm -f "$out/review/results.json"  # Do not mislabel a started probe NOT_RUN.
review_rc=0
bounded "$py" "$qa/review.py" > "$QA_PRIVATE/review.log" 2>&1 || review_rc=$?
receipt_rc=1
if test -f "$QA_PRIVATE/review-results.json" &&
   "$py" "$qa/review.py" --validate "$QA_PRIVATE/review-results.json"; then
  cp "$QA_PRIVATE/review-results.json" "$out/review/results.tmp"
  mv "$out/review/results.tmp" "$out/review/results.json"
  jq -c '.[]' "$out/review/results.json"
  receipt_rc=0
fi
# Only fixed numeric bounded counters and version, not raw stdout.
counter="$(grep -E '^Review counters [0-9]{1,3} [0-9]{1,3} [0-9]{1,3} [0-9]{1,3} [0-9]{1,2}$' "$QA_PRIVATE/review.log" || true)"
if [[ "$counter" =~ ^Review\ counters\ ([0-9]+)\ ([0-9]+)\ ([0-9]+)\ ([0-9]+)\ ([0-9]+)$ ]] &&
   (( BASH_REMATCH[1]<=26 && BASH_REMATCH[2]<=24 && BASH_REMATCH[2]<=BASH_REMATCH[1] && BASH_REMATCH[3]<=180 && BASH_REMATCH[4]<=220 && BASH_REMATCH[5]<=10 )) &&
   (( review_rc!=0 || (BASH_REMATCH[1]==26 && BASH_REMATCH[2]==23) )); then
  echo "$counter" | tee -a "$out/stages.txt"
else
  receipt_rc=1
fi
grep -E '^Chromium [0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' "$QA_PRIVATE/review.log" >> "$out/tool-versions.txt" || true
if test "$review_rc" != 0; then exit "$review_rc"; fi
test "$receipt_rc" = 0
jq -e 'length==18 and all(.[]; .result=="PASS")' "$out/review/results.json" >/dev/null
echo "PASS review (18); 65 named acceptance scenarios" | tee -a "$out/stages.txt"
remaining >/dev/null
stage=complete
