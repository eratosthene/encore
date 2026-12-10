#!/bin/sh
# Remove the Encore touchscreen kit (helper and kiosk). Leaves Encore and its config alone.
set -eu
sudo systemctl disable --now encore-kiosk.service encore-screend.service 2>/dev/null || true
sudo rm -f /etc/systemd/system/encore-kiosk.service /etc/systemd/system/encore-screend.service
sudo rm -rf /opt/encore-screen /run/encore-screen
sudo rm -f /etc/udev/rules.d/70-encore-kiosk-no-pointer.rules
sudo udevadm control --reload
sudo udevadm trigger --subsystem-match=input --action=change
sudo systemctl daemon-reload
echo "Removed. The kiosk profile (~/.cache/encore-kiosk) was left in place; delete it if you like."
