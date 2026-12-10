#!/bin/sh
# Install the Encore touchscreen kit on a Raspberry Pi: the screen helper and the Chromium
# kiosk. Run as the login user that should own the kiosk (it uses sudo). Safe to re-run.
#   ./install.sh [--port 80]        (the port Encore listens on, default 80)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
port=80
[ "${1:-}" = "--port" ] && port=${2:?--port needs a value}
user=$(id -un); uid=$(id -u); home=$HOME
[ "$uid" -ne 0 ] || { echo "run as the login user, not root"; exit 1; }

missing=""
for bin in cage chromium python3 curl; do command -v "$bin" >/dev/null 2>&1 || missing="$missing $bin"; done
if [ -n "$missing" ]; then
  echo "missing:$missing"
  echo "install with: sudo apt install chromium cage seatd"
  exit 1
fi

sudo install -m 0644 "$here/70-encore-kiosk-no-pointer.rules" /etc/udev/rules.d/70-encore-kiosk-no-pointer.rules
sudo udevadm control --reload
sudo udevadm trigger --subsystem-match=input --action=change
sudo install -d /opt/encore-screen
sudo install -m 0755 "$here/encore-screend.py" /opt/encore-screen/encore-screend.py
sudo install -m 0644 "$here/encore-screend.service" /etc/systemd/system/encore-screend.service
sed -e "s|@USER@|$user|g" -e "s|@UID@|$uid|g" -e "s|@HOME@|$home|g" -e "s|@PORT@|$port|g" \
  "$here/encore-kiosk.service.in" | sudo tee /etc/systemd/system/encore-kiosk.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now encore-screend.service
sudo systemctl enable encore-kiosk.service
sudo systemctl restart encore-kiosk.service
cat <<MSG

Installed. The screen helper is running; the kiosk starts once Encore answers on port $port.
Encore must be able to reach the helper: add this to its docker-compose volumes and recreate it:

      - /run/encore-screen:/run/encore-screen

Check:  systemctl status encore-screend encore-kiosk     Uninstall: ./uninstall.sh
MSG
