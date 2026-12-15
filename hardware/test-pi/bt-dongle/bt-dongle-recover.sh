#!/bin/sh
# The TP-Link UB500 often fails its first firmware download after a cold power-up
# ("command 0xfc20 tx timeout", then a reset loop). Re-enumerating the USB device works,
# so retry that until BlueZ has a controller. Does nothing when the dongle came up fine.
VID=2357
PID=0604

find_dev() {
  for d in /sys/bus/usb/devices/*; do
    [ -f "$d/idVendor" ] || continue
    if [ "$(cat "$d/idVendor")" = "$VID" ] && [ "$(cat "$d/idProduct")" = "$PID" ]; then
      basename "$d"
      return 0
    fi
  done
  return 1
}

has_controller() {
  [ -n "$(bluetoothctl list 2>/dev/null)" ]
}

sleep 15
for try in 1 2 3 4 5; do
  has_controller && { echo "bluetooth controller present"; exit 0; }
  dev=$(find_dev) || { echo "dongle $VID:$PID not found"; exit 0; }
  echo "no controller (try $try): re-enumerating $dev"
  echo "$dev" > /sys/bus/usb/drivers/usb/unbind
  sleep 3
  echo "$dev" > /sys/bus/usb/drivers/usb/bind
  sleep 12
done
has_controller || { echo "dongle still not up after retries" >&2; exit 1; }
