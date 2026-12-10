#!/usr/bin/env bash
# Install the Pi Switch soft-shutdown service. Run on the Pi as a sudo-capable user.
# Needs python3-gpiod (Raspberry Pi OS trixie ships it). Does not enable onboard-audio changes.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"

python3 -c 'import gpiod' 2>/dev/null || { echo "python3-gpiod missing: sudo apt install python3-gpiod" >&2; exit 1; }

# A press that is already in progress when the service starts counts as a shutdown/reboot
# request, so only (re)start it with the soft button released.
if [ "$(pinctrl lev 4 2>/dev/null || echo 0)" != "0" ]; then
  echo "GPIO4 is high (button held?). Release it and rerun." >&2
  exit 1
fi

sudo mkdir -p /opt/piswitch
[ -f /opt/piswitch/softshut.py ] && sudo cp -n /opt/piswitch/softshut.py /opt/piswitch/softshut.py.orig
sudo install -m 755 "$here/softshut.py" /opt/piswitch/softshut.py
sudo install -m 644 "$here/piswitch.service" /etc/systemd/system/piswitch.service
sudo systemctl daemon-reload
sudo systemctl enable --now piswitch.service
systemctl is-active piswitch.service
