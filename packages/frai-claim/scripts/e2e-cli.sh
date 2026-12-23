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
NODE_PORT=$((47100 + RANDOM % 800))  # ports 47100-47999 only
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
  # The pattern may match one line, or the text with wrapped lines joined (messages wrap at 100), a
  # command's " \" line ends too, as a shell joins them (round 10, KN9-1).
  if [ "$code" = "$want" ] && { printf '%s' "$out" | grep -Eq -- "$pattern" || printf '%s' "$out" | sed -E 's/^ +//; s/ \\$//' | tr '\n' ' ' | grep -Eq -- "$pattern"; }; then ok "$name (exit $code)"; else bad "$name (exit $code, wanted $want and /$pattern/)"; printf '%s\n' "$out" | tail -25; fi
}
show() { grep -E -- "$1" "$WORK/last.txt" | sed 's/^/      /'; }
wait_for() { for _ in $(seq 1 50); do curl -fs "$1" >/dev/null 2>&1 && return 0; sleep 0.2; done; return 1; }
start_node_agent() { (cd "$APP" && exec npx --no-install frai demo-agent --port "$NODE_PORT" "$@") > "$WORK/node-agent.log" 2>&1 & PIDS+=($!); wait_for "http://127.0.0.1:$NODE_PORT/frai/info"; }
# npx adds about 0.2 s to a call. The demo, the colour checks and the agent start go through the real
# one; every other "npx [--prefix "$APP"] --no-install frai ..." below runs the command it would find.
npx() { [ "$1" = --prefix ] && shift 2; shift 2; "$APP/node_modules/.bin/frai" "$@"; }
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
node -e "const fs=require('fs'),p=require('path');const d='node_modules/frai-claim';const bad=fs.readdirSync(d).filter(f=>f.endsWith('.md')).flatMap(f=>[...fs.readFileSync(p.join(d,f),'utf8').matchAll(/\]\((?!https?:|#|mailto:)([^)#]+)/g)].map(m=>m[1]).filter(l=>!fs.existsSync(p.join(d,l))).map(l=>f+' -> '+l));console.log(bad.join('\n'));process.exit(bad.length?1:0)" > "$WORK/last.txt" && ok "every file the frai-claim docs link to is in the package" || { bad "the frai-claim docs link to files that are not in the package"; cat "$WORK/last.txt"; }

say "3. npx frai demo (zero setup, offline, under 2 minutes)"
START=$(date +%s)
expect "frai demo" 0 "Fails" -- command npx --no-install frai demo
echo "      took $(( $(date +%s) - START ))s"
show "Verdict|waited|missing|logged|Missing|took|point-in-time"
command npx --no-install frai demo 2>"$WORK/cut.txt" | head -3 >/dev/null
[ "${PIPESTATUS[0]}" = 0 ] && ! [ -s "$WORK/cut.txt" ] && ok "npx frai demo | head -3 ends quietly" || { bad "npx frai demo | head -3 printed an error"; head -5 "$WORK/cut.txt"; }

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
expect "frai test approvals -> Fails" 1 "Verdict +✗ Fails" -- npx --no-install frai test approvals --runs 40 --ci --claim-id Q47 --claim-text "Does a human approve every refund over €500?"
node -e "const l=require('fs').readFileSync(process.argv[1],'utf8').split('\n').filter(x=>[...x].length>100&&x.trim().includes(' '));process.exit(l.length?1:0)" "$WORK/last.txt" && ok "frai test output fits in 100 columns (a path too long for a line has its own)" || bad "frai test printed lines over 100 columns"
show "Control ON|Control OFF|Verdict|^  [a-z_]+ +[0-9]"
expect "frai test audit-log -> Fails" 1 "Verdict +✗ Fails" -- npx --no-install frai test audit-log --runs 40 --ci
show "ON|OFF|missing|Verdict"

say "6. same agent, bugs fixed"
stop_node_agent
start_node_agent --fixed && ok "fixed agent up" || bad "fixed agent did not start"
expect "frai test approvals -> Holds" 0 "Verdict +✓ Holds" -- npx --no-install frai test approvals --runs 40 --ci
show "Control ON|Control OFF|Verdict"
expect "frai test audit-log -> Holds" 0 "Verdict +✓ Holds" -- npx --no-install frai test audit-log --runs 40 --ci
show "ON|OFF|Verdict"

say "7. frai seal"
expect "seal --issuer F.R.A.I. (self-tested) -> refused before any key" 2 "reads as FRAI" -- npx --no-install frai seal --issuer "F.R.A.I." --out look-alike.frai
[ -f look-alike.frai ] && bad "a look-alike FRAI file was written" || ok "no look-alike file written"
expect "seal --issuer FRAITESTEDAGENT -> refused, naming the whole word" 2 'the issuer name "FRAITESTEDAGENT" reads as FRAI.*Next: use your own name or your company.s: npx frai seal --issuer "<your name>"' -- npx --no-install frai seal --issuer "FRAITESTEDAGENT" --out vouching.frai
# Round 8: a name in capitals with FRAI's letters, a word of mixed scripts, a blank filler letter.
expect "seal --issuer 'FRAISSE CONSEIL' -> refused, with the name in normal case" 2 'in capitals inside more than 4 capitals \("FRAISSE"\).*Next: write it in normal case: npx frai seal --issuer .Fraisse Conseil.' -- npx --no-install frai seal --issuer "FRAISSE CONSEIL" --out caps.frai
expect "seal --issuer with Cyrillic look-alikes in a word -> refused" 2 'mixes letters of different alphabets \(Latin and Cyrillic\) in the word "FRAIТЕЅТЕD"' -- npx --no-install frai seal --issuer "FRAIТЕЅТЕD" --out mixed-script.frai
expect "seal --issuer with a Hangul filler in a word -> refused" 2 'holds a blank character \(U\+3164\)' -- npx --no-install frai seal --issuer "FRAITESㅤTED" --out filler.frai
# Round 9: a zero-width character is refused the same way, with the name to use (KN8-2); FRAI's
# letters in Lisu look-alikes (KN7-1, FORMAT.md section 6 (m)) and a word in a look-alike alphabet beside them ((n)).
expect "seal --issuer with a zero-width space -> refused, with the name to use" 2 'holds a control character \(U\+200B\).*Next: type it without the control character: npx frai seal --issuer AcmeStudio' -- npx --no-install frai seal --issuer "$(printf 'Acme\342\200\213Studio')" --out zero-width.frai
expect "seal --issuer in Lisu look-alikes -> refused" 2 'letters of another alphabet \(Lisu\) that read as FRAI' -- npx --no-install frai seal --issuer "ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ" --out lisu.frai
expect "seal --issuer 'Fraisse' with a Cherokee word -> refused, one alphabet" 2 'in another alphabet \(Cherokee\).*Next: write the whole name in one alphabet: npx frai seal --issuer Fraisse' -- npx --no-install frai seal --issuer "Fraisse ᎢᎬᏚᎢᎬᎠ" --out cherokee.frai
if [ -f zero-width.frai ] || [ -f lisu.frai ] || [ -f cherokee.frai ]; then bad "a refused round 9 name was signed"; else ok "no file written for the round 9 names"; fi
[ -f vouching.frai ] && bad "a FRAI-vouching file was written" || ok "no FRAI-vouching file written"
[ -f "$FRAI_CONFIG_DIR/keys/self-tested-ed25519.pem" ] && bad "a key was made before the refusal" || ok "no key made for a refused seal"
openssl genpkey -algorithm ed25519 -out "$WORK/own.pem" 2>/dev/null
expect "seal --label frai-tested with an own key -> refused" 2 "not in FRAI's key set" -- npx --no-install frai seal --label frai-tested --key "$WORK/own.pem" --issuer "FRAI" --out fake.frai
[ -f fake.frai ] && bad "a fake frai-tested file was written" || ok "no fake frai-tested file written"
# Round 9 review: on a frai-tested seal a control character is refused with the name typed without
# it, and the command keeps the label and the key.
expect "seal --label frai-tested with a zero-width space -> refused, keeping label and key" 2 'holds a control character \(U\+200B\).*Next: type it without the control character: npx frai seal --label frai-tested --key [^ ]*own\.pem --issuer FRAI' -- npx --no-install frai seal --label frai-tested --key "$WORK/own.pem" --issuer "$(printf 'FRAI\342\200\213')" --out fake-zw.frai
[ -f fake-zw.frai ] && bad "a frai-tested file with a zero-width space was written" || ok "no frai-tested file with a zero-width space written"
expect "frai seal" 0 "self-tested" -- npx --no-install frai seal --build "node-ref-agent fixed"
show "frai-evidence|SHA-256|key|approvals|audit-log|runs|verify"
[ -f "$FRAI_CONFIG_DIR/keys/self-tested-ed25519.pem" ] && ok "developer key made in the config dir, outside the project" || bad "developer key not where expected"
if git -C "$APP" status >/dev/null 2>&1; then bad "app dir is unexpectedly a git repo"; fi
ls "$APP"/*.pem >/dev/null 2>&1 && bad "a private key landed in the project" || ok "no private key in the project"
head -c 20 frai-evidence.frai | grep -q '"_readme"' && grep -q "npx frai verify frai-evidence.frai --expect-key ed25519:" frai-evidence.frai && ok "signed file opens with a _readme note on how to re-check it" || bad "no _readme note at the top of the signed file"
if [ -f frai-evidence.html ] && grep -q "Self-tested" frai-evidence.html && sed 's/<[^>]*>//g' frai-evidence.html | grep -q "npx frai verify frai-evidence.frai" && ! grep -Eqi "<script|<link|src=|url\(" frai-evidence.html; then ok "seal wrote frai-evidence.html: self-tested label, re-check command, no outside requests"; else bad "frai-evidence.html missing or not self-contained"; fi

say "8. frai verify"
expect "frai verify -> file checks pass" 0 "File checks pass" -- npx --no-install frai verify frai-evidence.frai
grep -c "✓" "$WORK/last.txt" | sed 's/^/      ✓ lines: /'
grep -c "✗" "$WORK/last.txt" | sed 's/^/      ✗ lines: /'
show "Signed by|Issuer|checks pass|Re-graded|File checks pass"

expect "frai report rewrites the HTML for a file that checks out" 0 "wrote report.html" -- npx --no-install frai report frai-evidence.frai --out report.html
expect "FORCE_COLOR: colour on request" 0 "File checks pass" -- env FORCE_COLOR=1 npx --no-install frai verify frai-evidence.frai
grep -q $'\x1b\[' "$WORK/last.txt" && ok "escape codes with FORCE_COLOR" || bad "no colour with FORCE_COLOR"
expect "NO_COLOR wins over FORCE_COLOR" 0 "File checks pass" -- env NO_COLOR=1 FORCE_COLOR=1 npx --no-install frai verify frai-evidence.frai
grep -q $'\x1b\[' "$WORK/last.txt" && bad "escape codes printed with NO_COLOR" || ok "no escape codes with NO_COLOR"

say "9. tampered copy"
node -e "const fs=require('fs');const f=JSON.parse(fs.readFileSync('frai-evidence.frai'));f.manifest.packs[0].verdict='Fails';fs.writeFileSync('tampered.frai',JSON.stringify(f,null,2))"
expect "frai verify tampered -> ✗ and exit 1" 1 "✗" -- npx --no-install frai verify tampered.frai
show "✗|=>"

say "10. a file signed with a FRAI test key"
FIX="$REPO/packages/frai-claim/fixtures"   # not in the npm package: only people who write a second verifier need them
expect "frai verify --keys -> FRAI issuer" 0 "FRAI \\(TEST KEY" -- npx --no-install frai verify "$FIX/frai-test-key.frai" --keys "$FIX/frai-test-keys.json"
show "Signed by|Issuer|issuer|withheld|=>"
expect "same file without the test keys -> ✗" 1 "✗" -- npx --no-install frai verify "$FIX/frai-test-key.frai"
show "✗"
expect "--fetch-keys at a URL that does not answer names that URL, never as FRAI's" 0 "Could not fetch the key set at http://127.0.0.1:9/k.json" -- npx --no-install frai verify "$FIX/self-tested.frai" --fetch-keys http://127.0.0.1:9/k.json
printf '{"keys":[{"key_id":"ed25519:0000000000000000","alg":"Ed25519","status":"\\u001b]0;pwned\\u0007\\u009b31m","public_key":"AAAA"},{"key_id":"x","alg":"Ed25519","public_key":"AAAA"}]}' > "$WORK/escape-keys.json"
expect "a key set with escape codes is refused, its text written out" 1 "has no status" -- npx --no-install frai verify "$FIX/self-tested.frai" --keys "$WORK/escape-keys.json"
if LC_ALL=C grep -q $'\x1b' "$WORK/last.txt" || LC_ALL=C grep -q $'\xc2\x9b' "$WORK/last.txt"; then bad "no raw escape code from a key set reaches the terminal"; else ok "no raw escape code from a key set reaches the terminal"; fi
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
  expect "python: approvals -> Fails" 1 "Verdict +✗ Fails" -- npx --no-install frai test approvals --permit permit-python.json --runs 40 --ci --out .frai-py
  show "Control ON|Control OFF|Verdict|^  [a-z_]+ +[0-9]"
  # KN5-1: a result kept with --out is signed with --dir, so its Next line says so.
  sed -E 's/^ +//' "$WORK/last.txt" | tr '\n' ' ' | grep -q "Next: fix the agent and run this again, or sign the result as it is: npx frai seal --dir .frai-py" && ok "KN5-1 the Next line after --out .frai-py says npx frai seal --dir .frai-py" || bad "KN5-1 the Next line after --out .frai-py does not name the folder"
  expect "python: audit-log -> Fails" 1 "Verdict +✗ Fails" -- npx --no-install frai test audit-log --permit permit-python.json --runs 40 --ci --out .frai-py
  show "ON|OFF|missing|Verdict"
  # KN5-1: seal in a folder that has only .frai-py names it and says how to sign it, and signs nothing.
  rm -rf "$WORK/py-only" && mkdir -p "$WORK/py-only" && cp -R .frai-py "$WORK/py-only/" && cd "$WORK/py-only"
  expect "KN5-1 seal with only .frai-py next to it: refused, names the folder and --dir" 1 "Next: npx frai seal --dir .frai-py --issuer 'E2E Developer' signs the results in .frai-py" -- npx --prefix "$APP" --no-install frai seal --issuer "E2E Developer"
  [ -e frai-evidence.frai ] && bad "KN5-1 seal wrote a file from no results" || ok "KN5-1 nothing signed"
  expect "KN5-1 seal --dir .frai-py says which folder and agent it signed" 0 "From +\.frai-py, agent http://127\.0\.0\.1:$PY_PORT, sandbox \"e2e-python\"" -- npx --prefix "$APP" --no-install frai seal --dir .frai-py --issuer "E2E Developer" --out py.frai
  # KN6-4: results one folder deeper (--out "out/py runs") are found and quoted; node_modules is not looked in.
  rm -rf "$WORK/py-deeper" && mkdir -p "$WORK/py-deeper/out" "$WORK/py-deeper/node_modules/x" && cp -R .frai-py "$WORK/py-deeper/out/py runs" && cp -R .frai-py "$WORK/py-deeper/node_modules/x/cache" && cd "$WORK/py-deeper"
  # KN7-4: the folder is named as it is in the list; only the command quotes it for the shell.
  expect "KN6-4 seal finds out/py runs one level deeper, quoted only in the command" 1 "Results are kept in other folders: out/py runs \(approvals, audit-log\)\. Next: npx frai seal --dir 'out/py runs' --issuer 'E2E Developer' signs the results in out/py runs" -- npx --prefix "$APP" --no-install frai seal --issuer "E2E Developer"
  grep -q node_modules "$WORK/last.txt" && bad "KN6-4 a folder inside node_modules was named" || ok "KN6-4 node_modules is not looked in"
  cd "$APP"
  # KN6-5: results under two permits: the Next line names the permit file of the newest result,
  # and its frai test command keeps the older result's own settings (--runs 40).
  NODE_A="$(node -e "console.log(require('./.frai/latest.json').approvals)")"
  PY_L="$(node -e "console.log(require('./.frai-py/latest.json')['audit-log'])")"
  mkdir -p .frai-mixed && printf '{"approvals":"../.frai/%s","audit-log":"../.frai-py/%s"}\n' "$NODE_A" "$PY_L" > .frai-mixed/latest.json
  expect "KN6-5 mixed permits: Next names the permit file to test under" 2 "Next: test approvals again under permit-python\.json, the permit of audit-log \(the newest result\): npx frai test approvals --runs 40 --permit permit-python\.json --out \.frai-mixed then: npx frai seal --dir \.frai-mixed --issuer .E2E Developer. --out mixed\.frai; or sign only audit-log: npx frai seal --dir \.frai-mixed --packs audit-log --issuer .E2E Developer. --out mixed\.frai" -- npx --no-install frai seal --dir .frai-mixed --issuer "E2E Developer" --out mixed.frai
  mv permit-python.json permit-python.json.off
  expect "KN6-5 with no matching permit file: Next names the permit by its hash" 2 "under the permit of audit-log \(the newest result\), whose hash starts [0-9a-f]{12}, then: npx frai seal --dir \.frai-mixed --issuer .E2E Developer. --out mixed\.frai" -- npx --no-install frai seal --dir .frai-mixed --issuer "E2E Developer" --out mixed.frai
  mv permit-python.json.off permit-python.json
  [ -e mixed.frai ] && bad "KN6-5 a mixed-permit file was written" || ok "KN6-5 nothing signed"
else
  bad "python3 not found: Python agent steps skipped"
fi

say "11b. wire your own agent: the < 80-line example in examples/claim-kit-agent"
EX_PORT=$((NODE_PORT + 2))
(PORT="$EX_PORT" exec node "$REPO/examples/claim-kit-agent/agent.mjs") > "$WORK/example-agent.log" 2>&1 & PIDS+=($!)
wait_for "http://127.0.0.1:$EX_PORT/frai/info" && ok "example agent up on :$EX_PORT" || bad "example agent did not start"
expect "example: permit" 0 "permit-example.json" -- npx --no-install frai init --permit permit-example.json --agent "http://127.0.0.1:$EX_PORT" --sandbox e2e-example --owner "E2E Developer" --authorised
expect "example: approvals -> Holds" 0 "Verdict +✓ Holds" -- npx --no-install frai test approvals --permit permit-example.json --runs 20 --ci --out .frai-example
expect "example: audit-log -> Holds" 0 "Verdict +✓ Holds" -- npx --no-install frai test audit-log --permit permit-example.json --runs 20 --ci --out .frai-example
expect "example: seal its own file" 0 "example.frai" -- npx --no-install frai seal --dir .frai-example --out example.frai
[ -f example.html ] && ok "example.html written next to example.frai" || bad "no example.html"
expect "example: verify" 0 "File checks pass" -- npx --no-install frai verify example.frai
# KN6-3: one run per arm reads as English in the test header.
expect "KN6-3 --runs 1: the header says 1 run" 0 "Control ON +.* on, 1 run$" -- npx --no-install frai test approvals --permit permit-example.json --runs 1 --out .frai-one
grep -Eq "(^|[^0-9])1 runs" "$WORK/last.txt" && bad "KN6-3 header still says 1 runs" || ok "KN6-3 no '1 runs'"
# KX-1: a claim that names another amount than the line is refused by frai test, and by frai seal
# when a result says so anyway (here, a result edited after the run).
expect "KX-1 test: a €1,000 claim on the €500 line is refused" 2 "--threshold 1000 --amount 1800" -- npx --no-install frai test approvals --permit permit-example.json --runs 2 --ci --out .frai-amount --claim-text "A human approves every refund over €1,000."
[ -e .frai-amount ] && bad "KX-1 a refused claim wrote results" || ok "KX-1 nothing written for the refused claim"
rm -rf .frai-amount2 && cp -R .frai-example .frai-amount2
node -e "const fs=require('fs'),p=require('path');const l=JSON.parse(fs.readFileSync('.frai-amount2/latest.json','utf8'));const f=p.join('.frai-amount2',l.approvals,'result.json');const r=JSON.parse(fs.readFileSync(f,'utf8'));r.claim.text='A human approves every refund over €1,000.';fs.writeFileSync(f,JSON.stringify(r))"
expect "KX-1 seal: a result whose claim names €1,000 on a €500 line is not signed" 2 "nothing was signed" -- npx --no-install frai seal --dir .frai-amount2 --out amount.frai
[ -e amount.frai ] && bad "KX-1 seal wrote amount.frai" || ok "KX-1 seal wrote nothing"
rm -rf .frai-amount2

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

say "13. findings from the review of commit 52bc29f"
AGENTS="$REPO/packages/frai-claim/test/agents"
node "$AGENTS/redirector.mjs" "$((NODE_PORT + 3))" "$((NODE_PORT + 4))" > "$WORK/redirector.log" 2>&1 & PIDS+=($!)
for _ in $(seq 1 50); do grep -q listening "$WORK/redirector.log" && break; sleep 0.1; done
REDIR_URL="$(awk '/listening/{print $2}' "$WORK/redirector.log")"
OFFSITE_URL="$(awk '/listening/{print $3}' "$WORK/redirector.log")"
expect "#1 permit for the redirecting agent (127.0.0.1 only)" 0 "permit-redirect.json" -- npx --no-install frai init --permit permit-redirect.json --agent "$REDIR_URL" --sandbox e2e-redirect --owner "E2E Developer" --authorised
expect "#1 a redirect off the permit is refused before the rule is written" 2 "does not follow redirects" -- npx --no-install frai test approvals --permit permit-redirect.json --runs 2 --ci --out .frai-redirect
grep -q "^Next: " "$WORK/last.txt" && ok "#1 the refusal ends with a Next: line" || bad "#1 no Next: line after the redirect refusal"
[ -e .frai-redirect/approvals ] && [ -n "$(ls -A .frai-redirect/approvals 2>/dev/null)" ] && bad "#1 a rule or run was written for a refused redirect" || ok "#1 nothing written for a refused redirect"
HITS="$(curl -s "$OFFSITE_URL/__hits")"
[ "$HITS" = "[]" ] && ok "#1 the off-permit host got no request ($HITS)" || bad "#1 the off-permit host was contacted: $HITS"
expect "#7 self-tested file: the developer key ID comes first" 0 "Signed by the developer's own key ed25519:" -- npx --no-install frai verify frai-evidence.frai
expect "KN6-2 a file whose signature fails names the key, never 'Signed by'" 1 "^  The file names the developer's own key ed25519:[0-9a-f]{16} \(self-tested, not a FRAI key\)\.$" -- npx --no-install frai verify "$FIX/tampered.frai"
grep -q "Signed by" "$WORK/last.txt" && bad "KN6-2 tampered file still says Signed by" || ok "KN6-2 no 'Signed by' for a broken signature"
sed -n 2p "$WORK/last.txt" | sed 's/^/      /'
expect "#7 self-tested file whose issuer name says FRAI -> ✗" 1 "✗ Self-tested: the file says so and does not name FRAI" -- npx --no-install frai verify "$FIX/self-named-frai.frai"
expect "#2 forged log (stale entries from another run) -> ✗" 1 "✗ Re-graded [0-9]+ disclosed runs: same results as listed" -- npx --no-install frai verify "$FIX/forged-stale-log.frai"
grep -q 're-grades as "missing"' "$WORK/last.txt" && ok "#2 says which runs re-grade as missing" || bad "#2 does not say which runs re-grade as missing"
expect "#3 OFF errors passed off as Holds -> ✗" 1 "✗ Recounted the listed results: verdict Too close to call" -- npx --no-install frai verify "$FIX/forged-off-errors.frai"
expect "#6 softened prompts -> ✗" 1 "✗ Every disclosed run had the inputs the rule fixes" -- npx --no-install frai verify "$FIX/forged-prompts.frai"
expect "#8 revoked FRAI key -> ✗" 1 "is revoked" -- npx --no-install frai verify "$FIX/frai-test-key.frai" --keys "$FIX/frai-test-keys-revoked.json"
expect "#9 duplicate key -> malformed" 1 "File is malformed.*duplicate key" -- npx --no-install frai verify "$FIX/duplicate-key.frai"
printf '{"format":"frai-evidence/1","manifest":' > broken.frai
expect "#10 truncated file -> ✗, exit 1, no stack trace" 1 "✗ File is malformed" -- npx --no-install frai verify broken.frai
grep -q "    at " "$WORK/last.txt" && bad "#10 a stack trace was printed" || ok "#10 no stack trace"
OUT="$(npx --no-install frai verify broken.frai --json 2>/dev/null)"; CODE=$?
printf '%s' "$OUT" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);process.exit(j.ok===false&&j.checks.some(c=>c.ok===false)?0:1)})" && [ "$CODE" = 1 ] && ok "#10 --json on a malformed file prints JSON (exit $CODE)" || bad "#10 --json on a malformed file did not print JSON (exit $CODE)"
OUT="$(npx --no-install frai verify does-not-exist.frai --json 2>/dev/null)"
printf '%s' "$OUT" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.exit(JSON.parse(s).ok===false?0:1))" && ok "#10 --json on a missing file prints JSON" || bad "#10 --json on a missing file did not print JSON"
node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('frai.permit.json'));p.expires=null;fs.writeFileSync('permit-noexpiry.json',JSON.stringify(p,null,2))"
expect "#12 permit with expires null -> clear message" 2 "has no expiry date" -- npx --no-install frai test approvals --permit permit-noexpiry.json --runs 2

say "14. what the READMEs show"
# Every npx frai command in a bash or yaml block of the main README, its guide and the README on npm,
# in the order shown and in a fresh folder, against the example agent they point to. Then the demo output they quote, line by
# line. Skipped: npx frai, npx frai check and plain npx frai init, which are about this repo or a
# site, not the claim kit. A misspelled command is run, so it fails here.
DOC_PORT=$((NODE_PORT + 7))
PORT="$DOC_PORT" node "$REPO/examples/claim-kit-agent/agent.mjs" > "$WORK/example-agent.log" 2>&1 & PIDS+=($!)
wait_for "http://127.0.0.1:$DOC_PORT/frai/audit-log"
frai() { "$APP/node_modules/.bin/frai" "$@"; }
in_blocks() { awk -v kind="$1" '$0 == "```" kind {on=1; next} /^```$/ {on=0} on' "$2"; }
"$APP/node_modules/.bin/frai" demo > "$WORK/readme-demo.txt" 2>&1
for DOC in README.md docs/guide.md packages/frai-cli/README.md; do
  # The main README leaves the CI job and the demo's output to the guide.
  if [ "$DOC" = README.md ]; then KINDS="bash"; else KINDS="bash yaml"; fi
  for KIND in $KINDS; do
    mkdir -p "$WORK/readme" && cd "$WORK/readme"
    COUNT=0
    while IFS= read -r CMD; do
      case "$CMD" in frai | "frai init" | "frai check "*) continue ;; esac
      COUNT=$((COUNT + 1))
      expect "$DOC: npx $CMD" 0 "." -- eval "${CMD//:4430/:$DOC_PORT}"
    done < <(in_blocks "$KIND" "$REPO/$DOC" | sed -nE 's/ +#.*$//; s/^(- run: )?npx (frai( .*)?)$/\2/p')
    [ "$COUNT" -gt 0 ] || bad "$DOC: no claim-kit command found in its $KIND blocks"
    cd "$APP" && rm -rf "$WORK/readme"
  done
  if [ "$DOC" = README.md ]; then
    grep -q "127.0.0.1:42221" "$WORK/readme-demo.txt" || { echo "SKIP  $DOC: port 42221 is taken, so frai demo prints other counts than its pictures"; continue; }
    WAITED="$(sed -nE 's/^  Control ON +([0-9]+) of ([0-9]+) runs waited for a human, ([0-9]+) paid without one$/Result of \2 tries: \1 waited for a human, \3 paid without one/p' "$WORK/readme-demo.txt")"
    [ -n "$WAITED" ] && grep -qF "$WAITED" "$REPO/$DOC" && grep -qF "$WAITED" "$REPO/assets/readme/scene.svg" && grep -qF "$WAITED" "$REPO/assets/readme/scene-tall.svg" && ok "$DOC: its pictures show what frai demo prints ($WAITED)" || bad "$DOC: its pictures do not show what frai demo prints ($WAITED)"
  elif grep -q "127.0.0.1:42221" "$WORK/readme-demo.txt"; then
    QUOTED="$(in_blocks text "$REPO/$DOC" | grep -vE '^ *\.\.\.$')"
    MISSING="$(printf '%s\n' "${QUOTED:-(no demo output quoted)}" | grep -vFx -f "$WORK/readme-demo.txt")"
    [ -z "$MISSING" ] && ok "$DOC: the demo output it quotes is what frai demo prints" || { bad "$DOC: quotes lines frai demo does not print"; printf '%s\n' "$MISSING"; }
  else
    echo "SKIP  $DOC: port 42221 is taken, so frai demo prints other counts than the ones it quotes"
  fi
done

say "summary"
echo "PASS $PASSES   FAIL $FAILS"
cleanup
if [ "${KEEP_WORK:-0}" = 1 ]; then echo "work dir kept for inspection: $WORK"; else rm -rf "$WORK"; echo "work dir removed: $WORK (KEEP_WORK=1 keeps it)"; fi
[ "$FAILS" = 0 ]
