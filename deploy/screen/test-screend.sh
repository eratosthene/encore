#!/bin/sh
# Smoke test for encore-screend.py against a fake backlight (no hardware, no root needed).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'kill "$pid" 2>/dev/null || true; rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bl/fake"
echo 255 > "$tmp/bl/fake/max_brightness"
echo 255 > "$tmp/bl/fake/brightness"
python3 "$here/encore-screend.py" --socket "$tmp/h.sock" --backlight-dir "$tmp/bl" --dry-run >/dev/null &
pid=$!
i=0; while [ ! -S "$tmp/h.sock" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
ask() { python3 - "$tmp/h.sock" "$1" <<'PY'
import socket, sys
s = socket.socket(socket.AF_UNIX); s.settimeout(3); s.connect(sys.argv[1])
s.sendall((sys.argv[2] + "\n").encode()); print(s.makefile().readline().strip())
PY
}
check() { [ "$1" = "$2" ] || { echo "FAIL: expected '$2' got '$1' ($3)"; exit 1; }; }
check "$(ask get)" "ok 100" "get at full"
check "$(ask 'brightness 50')" "ok 128" "50% of 255"
check "$(cat "$tmp/bl/fake/brightness")" "128" "sysfs value written"
check "$(ask 'brightness 1')" "ok 3" "1% -> raw 3"
check "$(ask 'brightness 0')" "err brightness must be 1-100" "0 rejected by the range"
check "$(ask 'brightness 101')" "err brightness must be 1-100" "101 rejected"
check "$(ask 'brightness 50; id')" "err not allowed" "no smuggled commands"
check "$(ask 'poweroff')" "ok" "poweroff (dry run)"
check "$(ask 'reboot')" "ok" "reboot (dry run)"
check "$(ask 'halt')" "err not allowed" "unknown command"
check "$(ask '')" "err not allowed" "empty"
echo "encore-screend: ok"
