#!/usr/bin/env bash
# Builds once, then runs every Rust test binary side by side. Usage: tools/test-rust.sh [-p crate]
set -u
cd "$(dirname "$0")/.."
bins=$(cargo test "$@" --no-run --message-format=json 2>/tmp/civ-build.log | grep -o '"executable":"[^"]*"' | cut -d'"' -f4 | grep -v 'civ-server.exe$' | sort -u)
if [ -z "$bins" ]; then grep -E "^(error|warning)" -A 14 /tmp/civ-build.log | head -120; exit 1; fi
grep -E "^(error|warning)" -A 14 /tmp/civ-build.log | head -60
dir=$(mktemp -d); pids=(); names=(); fail=0
while IFS= read -r b; do
  b=${b//\\\\//}; n=$(basename "$b" .exe); names+=("$n")
  case "$n" in ai_bots*|bots*) wd=crates/ai_bots;; server*|e2e*) wd=crates/server;; *) wd=crates/sim_core;; esac
  (cd "$wd" && "$b" --test-threads=6 >"$dir/$n" 2>&1) & pids+=($!)
done <<<"$bins"
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then echo "ok    ${names[$i]}: $(grep 'test result' "$dir/${names[$i]}")"
  else fail=1; echo "FAIL  ${names[$i]}"; grep -vE '^test .* ok$' "$dir/${names[$i]}" | tail -60; fi
done
exit $fail
