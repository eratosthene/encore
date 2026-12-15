# Bluetooth receiver on the test Pi

What was done on this Pi so Encore's Bluetooth receiver (ADR-0038: phone to Pi audio) works.
The code is generic and lives in Encore; this records what is particular to this Pi.

## Why the onboard Bluetooth is off

The Pi 3B's onboard chip (BCM43438, on the PL011 UART) corrupts the HCI stream under A2DP
load. A phone would connect, play about 10 seconds of silence, then drop, with kernel
messages `Frame reassembly failed (-84)`, `ACL packet for unknown connection handle` and
`hardware error 0xe7`. Lower CPU load, SBC-only codecs and a `performance` governor did not
help. A USB dongle fixed it: no drops and no kernel errors in testing.

## Hardware

TP-Link UB500 (USB `2357:0604`, Realtek RTL8761B). Needs `firmware-realtek` (loads
`rtl8761bu_fw.bin`); on this image the firmware was already present. Plugged straight into
the Pi's USB port, next to a Ralink RT5370 Wi-Fi stick that is not used for Bluetooth.

## Changes on the Pi

1. `/boot/firmware/config.txt` gained `dtoverlay=disable-bt` (backup kept as
   `config.txt.bak-prebt`). With it the dongle is `hci0`; without it Encore would pick the
   onboard adapter, because it uses the lowest-numbered one. Needs a reboot to apply. To
   try it live first: `echo serial0-0 | sudo tee /sys/bus/serial/drivers/hci_uart_bcm/unbind`.
2. The dongle came up soft-blocked by rfkill. `sudo rfkill unblock bluetooth` fixes it, and
   `systemd-rfkill` remembers the state under `/var/lib/systemd/rfkill/`.

To undo: remove the overlay line (or restore the backup) and reboot.

3. `bt-dongle/` installs `bt-dongle-recover.service` (script in `/usr/local/sbin`). On a cold
   boot the dongle usually fails its first firmware download (`command 0xfc20 tx timeout`,
   `download fw command failed (-110)`) and BlueZ has no controller. Re-enumerating the USB
   device fixes it, so the service does that, up to 5 tries, until `bluetoothctl list`
   shows a controller. It does nothing when the dongle came up fine.

## Gotchas

- Without the service above, the dongle can get stuck in a reset loop (`RTL: Read reg16 failed (-110)`, "Resetting usb
  device") right after BlueZ first powered it. Re-enumerating just that device fixed it, and
  it stayed stable after:
  `echo 1-1.4 | sudo tee /sys/bus/usb/drivers/usb/unbind` then `.../bind`. The `1-1.4` is
  the USB port path from `dmesg`.
- A phone paired to the onboard adapter must be forgotten on the phone and paired again.
- Connection is to the Pi's own `pispot-bt` alias (Encore sets it while the receiver is on).
