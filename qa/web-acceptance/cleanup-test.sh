#!/usr/bin/env bash
set -euo pipefail
umask 077
source "$(dirname "$0")/cleanup.sh"
test "$RUNNER_ENVIRONMENT" = github-hosted
port_free
tmp="$(mktemp -d "$RUNNER_TEMP/dash-cleanup-test.XXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
# Each case runs the actual EXIT handler against owned dummy resources.
exercise() (
  set -euo pipefail
  out="$tmp/$1"
  mkdir -p "$out"
  QA_PRIVATE="$out/private"
  fixture_path="$out/fixture"
  mkdir "$QA_PRIVATE"
  touch "$fixture_path"
  backend_attempted=0
  stage=controlled-cleanup
  server_pid=
  trap cleanup EXIT
  if test "$1" = already-exited; then
    setsid true &
    server_pid=$!
    wait "$server_pid"
    exit 0
  fi
  if test "$1" = stubborn; then
    setsid python3 -c 'import signal, time, pathlib, sys; signal.signal(signal.SIGTERM, signal.SIG_IGN); pathlib.Path(sys.argv[1]).touch(); time.sleep(60)' "$QA_PRIVATE/ready" &
    server_pid=$!
    for i in {1..50}; do
      test ! -e "$QA_PRIVATE/ready" || break
      sleep 0.1
    done
    test -e "$QA_PRIVATE/ready"
    exit 23
  fi
  # Inject a removal failure for only the owned dummy directory.
  # The outer test removes it after proving the failure was reported.
  rm() {
    if test "${*: -1}" = "$QA_PRIVATE"; then return 1; fi
    command rm "$@"
  }
  if test "$1" = cleanup-only; then exit 0; fi
  exit 23
)
for case_name in already-exited stubborn cleanup-only combined; do
  rc=0
  # Capture the expected nonzero exit; exercise reinstates strict mode.
  set +e
  exercise "$case_name"
  rc=$?
  set -e
  case "$case_name" in
    already-exited) expected=0 ;;
    stubborn|combined) expected=23 ;;
    cleanup-only) expected=1 ;;
  esac
  test "$rc" = "$expected"
  test ! -e "$tmp/$case_name/fixture"
  if [[ "$case_name" = already-exited || "$case_name" = stubborn ]]; then
    test ! -e "$tmp/$case_name/private"
    grep -Fxq 'PASS Web process settled and port released' "$tmp/$case_name/stages.txt"
    grep -Fxq 'PASS cleanup' "$tmp/$case_name/stages.txt"
  else
    test -d "$tmp/$case_name/private"
    grep -Fxq 'FAIL private directory removal' "$tmp/$case_name/stages.txt"
    grep -Fxq 'FAIL cleanup' "$tmp/$case_name/stages.txt"
    ! grep -Fxq 'PASS cleanup' "$tmp/$case_name/stages.txt"
  fi
  if test "$rc" != 0; then
    grep -Fxq "FAIL stage: controlled-cleanup (exit $rc)" "$tmp/$case_name/stages.txt"
  fi
  port_free
  echo "PASS cleanup regression: $case_name (exit $rc)"
done
