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
test "$GITHUB_EVENT_NAME:$GITHUB_REF" = workflow_dispatch:refs/heads/qa/w-i3.1-consolidated-diagnostics
test "$GITHUB_ACTOR" = Syris-EkzD
test "$GITHUB_TRIGGERING_ACTOR" = Syris-EkzD
test "$GITHUB_RUN_ATTEMPT" = 1
[[ "$DIAGNOSTIC_SHA" =~ ^[0-9a-f]{40}$ && "$DIAGNOSTIC_TREE" =~ ^[0-9a-f]{40}$ ]]
test "$DIAGNOSTIC_SHA" = "$WORKFLOW_SHA"
test "$WORKFLOW_SHA" = "$GITHUB_SHA"
test "$DIAGNOSTIC_BASE" = 4f7de7cb8c368541b6e93840c2b7fc712dd389ad
test "$(git -C harness rev-parse HEAD)" = "$DIAGNOSTIC_SHA"
test "$(git -C harness rev-parse HEAD^{tree})" = "$DIAGNOSTIC_TREE"
test "$WEB_SHA" = c5ae9ec3732ee515cad06fa5fefafa3e9df00a94
test "$BACKEND_SHA" = 2228d74575103e3073245d369fbb22fce95f1958
test "$(git -C web rev-parse HEAD)" = "$WEB_SHA"
test "$(git -C backend rev-parse HEAD)" = "$BACKEND_SHA"
test "$(git -C web rev-parse HEAD^{tree})" = 05e5813a1c402a500e2c6ca47df8759b5916c462
test "$(git -C backend rev-parse HEAD^{tree})" = e162bc976cb377f26698f218fa48953fcd161f10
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
# Pure deterministic diagnostics checks; use the existing phase/deadline.
student_schema='def bounded_int($lo;$hi): type=="number" and floor==. and . >= $lo and . <= $hi;
    def network_event:
      type=="object" and (keys|sort)==["abort_state","context","detail","endpoint","expected","kind","method","stage","substage"] and
      (.kind|bounded_int(1;3)) and (.stage|bounded_int(1;23)) and (.substage|bounded_int(0;999999)) and
      (.context|bounded_int(0;8)) and (.method|bounded_int(0;7)) and (.endpoint|bounded_int(0;12)) and
      (.expected|bounded_int(0;2)) and (.abort_state|bounded_int(0;3)) and
      (if .kind==2 then (.detail|bounded_int(500;600))
       else .method==1 and (.detail|bounded_int(0;8)) and .expected==(if .kind==3 then 1 else 0 end) end);
    def post_row($nav):
      type=="object" and (keys|sort)==["action","ambiguous","dispatch_nav","navigation","ordinal","resource","response_nav","stage","status","substage","terminal","terminal_nav"] and
      (.ordinal|bounded_int(1;32)) and (.stage|bounded_int(1;23)) and (.substage|bounded_int(0;999999)) and
      (.action|type=="boolean") and (.ambiguous|type=="boolean") and (.navigation|type=="boolean") and (.resource|bounded_int(1;4)) and
      (.dispatch_nav|bounded_int(0;$nav)) and (.response_nav|bounded_int(0;$nav)) and (.terminal_nav|bounded_int(0;$nav)) and
      (.status==0 or (.status|bounded_int(100;600))) and (.terminal|bounded_int(0;2)) and
      (if .status==0 then .response_nav==0 else .response_nav>=.dispatch_nav end) and
      (if .terminal==0 then .terminal_nav==0 else .terminal_nav>=.dispatch_nav and .terminal_nav>=.response_nav end) and
      (if .terminal==1 then .status!=0 or .ambiguous else true end);
    def correlation_receipt:
      . as $n | .correlation as $c |
      ($c|type=="object" and (keys|sort)==["error","links","navigation_count","overflow","requests","s10"]) and
      ($c.error|type=="boolean") and ($c.overflow|type=="boolean") and ($c.navigation_count|bounded_int(0;65535)) and
      ($c.requests|type=="array" and length<=32 and all(.[];post_row($c.navigation_count))) and
      ($c.requests|map(.ordinal)==[range(1;length+1)]) and
      (if $c.overflow then ($c.requests|length)==32 else true end) and
      (if $c.error then true else all($c.requests[]; .ambiguous|not) end) and
      ($c.s10|bounded_int(0;($c.requests|length))) and
      (if $c.s10==0 then true else ($c.requests[$c.s10-1]|.action and .stage==10 and (.ambiguous|not)) end) and
      ($c.links|type=="array" and length==($n.events|length)) and
      all(range(0;($n.events|length)); . as $i | $n.events[$i] as $e | $c.links[$i] as $l |
        ($l|type=="object" and (keys|sort)==["request","s10_match"]) and
        ($l.request|bounded_int(0;($c.requests|length))) and ($l.s10_match|bounded_int(0;2)) and
        ($l.s10_match==(if $l.request==0 or $c.s10==0 then 0 elif $l.request==$c.s10 then 1 else 2 end)) and
        (if $e.context!=2 or $e.method!=1 then $l.request==0
         elif $l.request==0 then $c.error or $c.overflow
         else ($c.requests[$l.request-1]|(.ambiguous|not) and (if $e.kind==2 then .status==$e.detail else .terminal==2 end)) end));
    def network_receipt:
      type=="object" and (keys|sort)==["abort_state","correlation","events","observer_error","overflow","total","unexpected_count"] and
      (.total|bounded_int(0;65535)) and (.unexpected_count|bounded_int(0;65535)) and
      (.overflow|type=="boolean") and (.observer_error|type=="boolean") and (.abort_state|bounded_int(0;3)) and
      (.events|type=="array" and length<=16 and all(.[];network_event)) and
      .overflow==(.total>16) and .unexpected_count<=.total and
      (.events|length)==([.total,16]|min) and
      (if .observer_error then true else all(.events[]; .expected!=2) end) and
      (if .overflow then .unexpected_count>=([.events[]|select(.kind!=3)]|length)
       else .unexpected_count==([.events[]|select(.kind!=3)]|length) end) and correlation_receipt;
    def receipt:
    type=="array" and length==22 and map(.scenario)==[range(1;23)|"S"+(if .<10 then "0" else "" end)+(tostring)] and all(.[]; (keys|sort)==["observed","result","scenario"] and (.result=="PASS" or .result=="FAIL" or .result=="NOT_RUN") and (.observed|type=="object") and all(.observed|del(.network)|to_entries[]; (.key|IN("accepted","artificial_clock","assessment_centavos","bounded_empty","clock_restored","compact_width","conflicts","deadline_denied","decisions","denials","denied","desktop_width","effective_centavos","empty","exact_replay","exception_kind","exceptions","excess_centavos","finalized","forwarded_posts","history_count","invalid_denied","keyboard","linked","locked","management","no_leak","optional_accepted","ordered","original_centavos","overflow","own_count","own_officer","posts","recorded_centavos","redirects","required","restored","retained_exact","revision","rows","settlement_denied","stale_dispatched","storage_cleared","substage","unchanged","unlocked")) and ((.value|type)=="boolean" or (.value|type)=="number")) and
      (if .scenario=="S22" then (.observed.network|network_receipt) and
        (if .result=="PASS" then (.observed.network|.unexpected_count==0 and (.overflow|not) and (.observer_error|not) and (.correlation|(.error|not) and (.overflow|not) and .s10>0)) else true end)
       else (.observed|has("network")|not) end)) and
      (if .[9].result=="PASS" then (.[21].observed.network.correlation|.s10>0 or .error or .overflow) else true end);
    def sample:
      [range(1;23)|{scenario:("S"+(if .<10 then "0" else "" end)+(tostring)),result:"NOT_RUN",observed:{}}] |
      .[9].result="PASS" | .[21].result="FAIL" |
      .[21].observed={substage:2202,exception_kind:1,network:{total:1,unexpected_count:1,overflow:false,observer_error:false,abort_state:0,
        events:[{kind:1,stage:10,substage:10150,context:2,method:1,endpoint:1,detail:1,expected:0,abort_state:0}],
        correlation:{error:false,overflow:false,navigation_count:1,s10:1,links:[{request:1,s10_match:1}],
          requests:[{ordinal:1,stage:10,substage:1014,action:true,resource:1,navigation:false,dispatch_nav:0,status:200,response_nav:0,terminal:2,terminal_nav:1,ambiguous:false}]}}};
    if $selftest then
      sample as $s |
      ($s|.[21].result="PASS"|.[21].observed.network |=
        (.events=[{kind:3,stage:12,substage:120150,context:2,method:1,endpoint:1,detail:2,expected:1,abort_state:2}]|
         .unexpected_count=0|.abort_state=2|
         .correlation.requests[0].terminal=1|
         .correlation.requests += [(.correlation.requests[0]|.ordinal=2|.stage=12|.substage=12014|.status=0|.terminal=2)]|
         .correlation.links=[{request:2,s10_match:2}])) as $pass |
      ($s|.[21].result="NOT_RUN"|.[9].result="NOT_RUN"|.[21].observed.network |=
        (.total=0|.unexpected_count=0|.events=[]|
         .correlation={error:false,overflow:false,navigation_count:0,s10:0,links:[],requests:[]})) as $early |
      all([$s,$pass,$early,($s|.[21].observed.network.correlation.requests[0].status=0),
           ($s|.[21].observed.network.correlation|= (.error=true|.s10=0|.links[0]={request:0,s10_match:0})),
           ($s|.[21].observed.network.events[0].context=1|.[21].observed.network.correlation.links[0]={request:0,s10_match:0})][]; receipt) and
      all([($s|del(.[21].observed.network.correlation)),
           ($s|.[21].observed.network.correlation.raw="forbidden"),
           ($s|.[21].observed.network.correlation.requests[0].ordinal=2),
           ($s|.[21].observed.network.correlation.requests[0].action=1),
           ($s|.[21].observed.network.correlation.requests[0].terminal_nav=2),
           ($s|.[21].observed.network.correlation.requests[0].terminal=1),
           ($s|.[21].observed.network.correlation.links[0].s10_match=2),
           ($s|.[21].observed.network.correlation.links[0].request=0|.[21].observed.network.correlation.links[0].s10_match=0),
           ($s|.[21].observed.network.correlation.overflow=true),
           ($s|.[21].result="PASS"),
           ($pass|.[21].observed.network.correlation.error=true),
           ($pass|.[21].observed.network.correlation.requests[1].ambiguous=true),
           ($pass|.[21].observed.network.correlation.links[0].request=1|.[21].observed.network.correlation.links[0].s10_match=1),
           ($pass|.[21].observed.network.correlation.s10=0)][]; (try receipt catch false)|not)
    else type=="array" and length==1 and (.[0]|receipt) end'
bounded "$py" "$qa/student.py" --correlation-self-test
bounded jq -ne --argjson selftest true "$student_schema" >/dev/null
echo "PASS student correlation receipt schema: 6 valid, 14 invalid"
student_rc=0
bounded "$py" "$qa/student.py" > "$QA_PRIVATE/student.log" 2>&1 || student_rc=$?
receipt_rc=0
if test -f "$QA_OUT/results.json"; then
  # Fixed schema and key allowlist; quarantine invalid output, never upload it.
  jq -se --argjson selftest false "$student_schema" "$QA_OUT/results.json" >/dev/null 2>&1 || receipt_rc=$?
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
