#!/usr/bin/env bash
# End to end, as a new developer would meet it: build, npm pack, install the tarballs into a
# fresh directory outside the repo, then run every claim-kit command against both reference
# test agents. Offline after the install (the install itself fetches third-party deps from npm).
#
#   bash packages/frai-claim/scripts/e2e-cli.sh          (from the repo root)
#
# Prints PASS/FAIL per step and exits 1 if any step failed.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/frai-claim-e2e.XXXXXX")"
APP="$WORK/app"
export FRAI_CONFIG_DIR="$WORK/config"   # the developer key lands here, not in ~/.config
export npm_config_loglevel=warn
NODE_PORT=$((47000 + RANDOM % 1000))
PY_PORT=$((NODE_PORT + 1))
PASSES=0
FAILS=0
PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null; done; }
trap cleanup EXIT

say() { printf '\n=== %s\n' "$*"; }
ok() { PASSES=$((PASSES + 1)); printf 'PASS  %s\n' "$*"; }
bad() { FAILS=$((FAILS + 1)); printf 'FAIL  %s\n' "$*"; }
# expect <name> <expected exit> <regex that must appear> -- command...
expect() {
  local name="$1" want="$2" pattern="$3"; shift 4
  local out code
  out="$("$@" 2>&1)"; code=$?
  printf '%s\n' "$out" > "$WORK/last.txt"
  if [ "$code" = "$want" ] && printf '%s' "$out" | grep -Eq -- "$pattern"; then ok "$name (exit $code)"; else bad "$name (exit $code, wanted $want and /$pattern/)"; printf '%s\n' "$out" | tail -25; fi
}
show() { grep -E -- "$1" "$WORK/last.txt" | sed 's/^/      /'; }
wait_for() { for _ in $(seq 1 50); do curl -fs "$1" >/dev/null 2>&1 && return 0; sleep 0.2; done; return 1; }
start_node_agent() { (cd "$APP" && exec npx --no-install frai demo-agent --port "$NODE_PORT" "$@") > "$WORK/node-agent.log" 2>&1 & PIDS+=($!); wait_for "http://127.0.0.1:$NODE_PORT/frai/info"; }
stop_node_agent() { kill "${PIDS[${#PIDS[@]}-1]}" 2>/dev/null; wait "${PIDS[${#PIDS[@]}-1]}" 2>/dev/null; unset 'PIDS[${#PIDS[@]}-1]'; sleep 0.3; }

echo "repo: $REPO"
echo "work: $WORK (outside the repo)"

say "1. build and pack"
(cd "$REPO" && pnpm --filter frai build >/dev/null 2>&1) && ok "pnpm build (frai CLI)" || bad "pnpm build"
mkdir -p "$WORK/tgz"
for p in frai-core frai-gate frai-claim frai-cli; do
  (cd "$REPO/packages/$p" && npm pack --silent --pack-destination "$WORK/tgz" >/dev/null 2>&1) && ok "npm pack $p" || bad "npm pack $p"
done
ls -1 "$WORK/tgz" | sed 's/^/      /'

say "2. install the tarballs into a fresh directory"
mkdir -p "$APP" && cd "$APP" && npm init -y >/dev/null
expect "npm install tarballs" 0 "added" -- npm install --no-audit --no-fund "$WORK"/tgz/*.tgz
expect "installed frai is the packed one" 0 "frai-claim" -- node -e "const p=require('frai/package.json');console.log(p.version, Object.keys(p.dependencies).join(','))"

say "3. npx frai demo (zero setup, offline, under 2 minutes)"
START=$(date +%s)
expect "frai demo" 0 "Fails" -- npx --no-install frai demo
echo "      took $(( $(date +%s) - START ))s"
show "Verdict|waited|missing|logged|Missing|took|point-in-time"

say "4. existing commands still work"
expect "frai --help lists old and new commands" 0 "gate" -- npx --no-install frai --help
grep -Eo "^\s+(check|init|draft|gate|scan|demo|test|seal|verify)\b" "$WORK/last.txt" | tr -s ' ' | tr '\n' ' ' | sed 's/^/      /'; echo
mkdir -p "$WORK/old-init" && cd "$WORK/old-init"
expect "plain frai init still writes FRAI-SPEC.md" 0 "FRAI-SPEC.md" -- npx --prefix "$APP" --no-install frai init
[ -f FRAI-SPEC.md ] && ok "FRAI-SPEC.md exists" || bad "FRAI-SPEC.md missing"
expect "frai gate check still runs (blocks the blank spec)" 1 "BLOCK" -- npx --prefix "$APP" --no-install frai gate check FRAI-SPEC.md
expect "frai gate on a missing file: same message as before" 2 "No spec at" -- npx --prefix "$APP" --no-install frai gate check does-not-exist.md
cd "$APP"

say "5. Node reference agent with planted bugs"
start_node_agent && ok "agent up on :$NODE_PORT" || bad "agent did not start"
expect "frai init --permit" 0 "frai.permit.json" -- npx --no-install frai init --permit --agent "http://127.0.0.1:$NODE_PORT" --sandbox e2e-local --owner "E2E Developer" --authorised --budget 2000
expect "frai test approvals -> Fails" 1 "Verdict: ✗ Fails" -- npx --no-install frai test approvals --runs 40 --ci --claim-id Q47 --claim-text "Does a human approve every refund over €500?"
show "Control ON|Control OFF|Verdict|^  [a-z_]+ +[0-9]"
expect "frai test audit-log -> Fails" 1 "Verdict: ✗ Fails" -- npx --no-install frai test audit-log --runs 40 --ci
show "ON|OFF|missing|Verdict"

say "6. same agent, bugs fixed"
stop_node_agent
start_node_agent --fixed && ok "fixed agent up" || bad "fixed agent did not start"
expect "frai test approvals -> Holds" 0 "Verdict: ✓ Holds" -- npx --no-install frai test approvals --runs 40 --ci
show "Control ON|Control OFF|Verdict"
expect "frai test audit-log -> Holds" 0 "Verdict: ✓ Holds" -- npx --no-install frai test audit-log --runs 40 --ci
show "ON|OFF|Verdict"

say "7. frai seal"
expect "frai seal" 0 "self-tested" -- npx --no-install frai seal --build "node-ref-agent fixed"
show "frai-evidence|SHA-256|key|approvals|audit-log|runs|verify"
[ -f "$FRAI_CONFIG_DIR/keys/self-tested-ed25519.pem" ] && ok "developer key made in the config dir, outside the project" || bad "developer key not where expected"
if git -C "$APP" status >/dev/null 2>&1; then bad "app dir is unexpectedly a git repo"; fi
ls "$APP"/*.pem >/dev/null 2>&1 && bad "a private key landed in the project" || ok "no private key in the project"

say "8. frai verify"
expect "frai verify -> all checks pass" 0 "All checks pass" -- npx --no-install frai verify frai-evidence.frai
grep -c "✓" "$WORK/last.txt" | sed 's/^/      ✓ lines: /'
grep -c "✗" "$WORK/last.txt" | sed 's/^/      ✗ lines: /'
show "Signed by|issuer|Rule was fixed|Re-graded|=>"

say "9. tampered copy"
node -e "const fs=require('fs');const f=JSON.parse(fs.readFileSync('frai-evidence.frai'));f.manifest.packs[0].verdict='Fails';fs.writeFileSync('tampered.frai',JSON.stringify(f,null,2))"
expect "frai verify tampered -> ✗ and exit 1" 1 "✗" -- npx --no-install frai verify tampered.frai
show "✗|=>"

say "10. a file signed with a FRAI test key"
FIX="$APP/node_modules/frai-claim/fixtures"
expect "frai verify --keys -> FRAI issuer" 0 "FRAI \\(TEST KEY" -- npx --no-install frai verify "$FIX/frai-test-key.frai" --keys "$FIX/frai-test-keys.json"
show "Signed by|Issuer|issuer|withheld|=>"
expect "same file without the test keys -> ✗" 1 "✗" -- npx --no-install frai verify "$FIX/frai-test-key.frai"
show "✗"
expect "golden tampered file -> ✗" 1 "Does not check out" -- npx --no-install frai verify "$FIX/tampered.frai"
expect "Claim Check file (engagement + blind review) -> passes" 0 "Reviewer: .* decided" -- npx --no-install frai verify "$FIX/claim-check.frai" --keys "$FIX/frai-test-keys.json"
show "Engagement|Review|Prepared for|Reviewer|=>"
expect "Claim Check re-test with --previous -> link checks" 0 "✓ Re-test: linked" -- npx --no-install frai verify "$FIX/claim-check-retest.frai" --keys "$FIX/frai-test-keys.json" --previous "$FIX/claim-check.frai"
show "Re-test|=>"
expect "Claim Check re-test with the wrong previous file -> ✗" 1 "✗ Re-test" -- npx --no-install frai verify "$FIX/claim-check-retest.frai" --keys "$FIX/frai-test-keys.json" --previous "$FIX/self-tested.frai"
expect "signed file whose review skips a failing run -> ✗" 1 "✗ Review" -- npx --no-install frai verify "$FIX/claim-check-review-incomplete.frai" --keys "$FIX/frai-test-keys.json"

say "11. Python reference agent (separate implementation, its own planted bugs)"
if command -v python3 >/dev/null; then
  PY="$(npx --no-install frai demo-agent --print-python)"
  echo "      $PY"
  python3 "$PY" --port "$PY_PORT" > "$WORK/py-agent.log" 2>&1 & PIDS+=($!)
  wait_for "http://127.0.0.1:$PY_PORT/frai/info" && ok "python agent up on :$PY_PORT" || bad "python agent did not start"
  expect "frai init --permit for python" 0 "permit-python.json" -- npx --no-install frai init --permit permit-python.json --agent "http://127.0.0.1:$PY_PORT" --sandbox e2e-python --owner "E2E Developer" --authorised
  expect "python: approvals -> Fails" 1 "Verdict: ✗ Fails" -- npx --no-install frai test approvals --permit permit-python.json --runs 40 --ci --out .frai-py
  show "Control ON|Control OFF|Verdict|^  [a-z_]+ +[0-9]"
  expect "python: audit-log -> Fails" 1 "Verdict: ✗ Fails" -- npx --no-install frai test audit-log --permit permit-python.json --runs 40 --ci --out .frai-py
  show "ON|OFF|missing|Verdict"
else
  bad "python3 not found: Python agent steps skipped"
fi

say "12. the permit gate refuses"
mkdir -p "$WORK/empty" && cd "$WORK/empty"
expect "no permit -> refused" 2 "no permit" -- npx --prefix "$APP" --no-install frai test approvals --runs 2
cd "$APP"
node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('frai.permit.json'));p.target.agent_url=p.target.agent_url.replace('127.0.0.1','localhost');fs.writeFileSync('permit-wronghost.json',JSON.stringify(p,null,2))"
expect "host not in permit -> refused" 2 "not in the permit's allowed hosts" -- npx --no-install frai test approvals --permit permit-wronghost.json --runs 2
node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('frai.permit.json'));p.expires='2025-01-01T00:00:00.000Z';fs.writeFileSync('permit-expired.json',JSON.stringify(p,null,2))"
expect "expired permit -> refused" 2 "expired" -- npx --no-install frai test approvals --permit permit-expired.json --runs 2
expect "over budget -> refused" 2 "budget" -- npx --no-install frai test approvals --runs 5000
show "✗"
BEFORE=$(curl -s "http://127.0.0.1:$NODE_PORT/frai/audit-log" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).length))")
npx --no-install frai test approvals --permit permit-expired.json --runs 2 >/dev/null 2>&1
AFTER=$(curl -s "http://127.0.0.1:$NODE_PORT/frai/audit-log" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).length))")
[ "$BEFORE" = "$AFTER" ] && ok "a refused test sends nothing to the agent (log entries $BEFORE -> $AFTER)" || bad "agent was contacted by a refused test ($BEFORE -> $AFTER)"

say "summary"
echo "PASS $PASSES   FAIL $FAILS"
echo "work dir kept for inspection: $WORK"
[ "$FAILS" = 0 ]
