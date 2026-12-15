# Test Pi: hardware and changes to stock Raspberry Pi OS

The Pi that Encore runs on for development: a Raspberry Pi 3B (1 GB) on Raspberry Pi OS
trixie (64-bit) with a HiFiBerry DAC+, the official 7" touchscreen and a Pi Supply Switch
power module. Connection details are in the gitignored `.hardware` file at the repo root.
Everything here was done by hand on that Pi; this folder is the record, so it can be
rebuilt or undone.

```
piswitch/   Pi Switch soft-shutdown service (script, systemd unit, installer)
tuning/     apply.sh / revert.sh for every change made to stock Raspberry Pi OS
bluetooth-receiver.md  USB Bluetooth dongle for the phone-to-Pi receiver, onboard Bluetooth disabled
bt-dongle/             boot service that re-enumerates the Bluetooth dongle after a failed cold-boot firmware load
touchscreen-kiosk.md   the Chromium kiosk for Encore's /screen page, its helper and udev rule
screen-plan.md         the build plan for that page
```

**Current status:** the Pi Switch is bypassed (the screen has its own supply and the
`piswitch` service is disabled); soft power-off now lives on the touchscreen. See
`touchscreen-kiosk.md`. The Pi Switch notes below are kept as a record.

Encore itself runs in Docker (`~/encore/docker-compose.yml`, host network; the image is the
CI-built `ghcr.io/eratosthene/encore:develop` or a local `encore:screen`). That is covered by `docs/agents/deploy.md`, not here.

## Pi Switch (`piswitch/`)

Header wiring (physical pin numbers): module pin 7 to Pi pin 7 (GPIO4, input), module pin 8
to Pi pin 11 (GPIO17, output). There is no separate ground on that header.

Buttons on the module:

| Button | Does |
|---|---|
| 1 | Power on only |
| 2 | Soft off (short press) or reboot (hold 3 s or more) |
| 3 | Hard power off only (cuts power at once) |

How it works: the Pi holds GPIO17 high while running. That line lights the module's LED,
holds its relay on, and is also where the soft button gets its level: pressing button 2
connects GPIO17 to GPIO4 through a 1 kΩ resistor (10 kΩ pull-down). So the soft button
needs both wires, and GPIO17 must stay high continuously.

`softshut.py` waits for a rising edge on GPIO4 using libgpiod (kernel edge events, 0% CPU
idle; the stock `RPi.GPIO` script uses ~6% of a core through rpi-lgpio's polling thread).
After a press it samples the pin every 20 ms for 2 s: released before the last 300 ms means
poweroff (it drives GPIO17 low first), still held means reboot. The tail window tolerates a
worn switch that drops contact for a moment. Every decision is appended to
`/var/log/piswitch.log` with a one-character-per-100 ms trace, which survives a poweroff
(the journal does not).

Quirks:
- After a soft shutdown a capacitor keeps the relay held for about 2 minutes, so button 1
  does nothing until it discharges. Wait, or press 3 then 1.
- A press already in progress when the service (re)starts is read as a shutdown/reboot
  request. Only restart `piswitch` with button 2 released. `install.sh` refuses if GPIO4 is high.
- Set `PISWITCH_DRY_RUN=1` to log the decision instead of acting:
  `sudo systemctl stop piswitch && sudo PISWITCH_DRY_RUN=1 python3 /opt/piswitch/softshut.py`
- Button 2 on this unit is worn. A part swap (a 4-pin tactile switch) would fix it.

Install: `./piswitch/install.sh` on the Pi. Upstream reference: github.com/PiSupply/Pi-Supply-Switch.

## Changes to stock Raspberry Pi OS (`tuning/`)

`tuning/apply.sh` applies all of these (run as the normal login user, passwordless sudo
needed, reboot afterwards); `tuning/revert.sh` undoes them. Pass `--keep-desktop` to apply.sh
to skip the console-boot switch.

| Change | Why |
|---|---|
| `dtoverlay=hifiberry-dacplus` under `[all]` in `/boot/firmware/config.txt` (onboard audio left on) | HiFiBerry DAC+ output. Appears as `alsa_output.platform-soc_sound.stereo-fallback` |
| `gpu_mem=16` (same file) | Gives ~50 MB back to the OS; the default split is 76 MB |
| Boot to console: `systemctl set-default multi-user.target` | No desktop session (~230 MB). The touchscreen stays blank |
| Disabled: `cups` (+ socket, path, browsed), `rpcbind` (+ socket), `nfs-blkmap`, `wayvnc-control`, `NetworkManager-wait-online`, `glamor-test`, `rp1-test` | Unused here; shortens boot |
| `/etc/cloud/cloud-init.disabled` | cloud-init is only needed on first boot (~7 s of boot) |
| Masked user units: `xdg-desktop-portal*`, `xdg-document-portal`, `xdg-permission-store`, `gvfs-*-volume-monitor` | Desktop helpers (~110 MB) |
| Masked user units: `pipewire` (+ socket), `pipewire-pulse` (+ socket), `wireplumber`, `filter-chain`, `mpris-proxy` | Encore runs its own PipeWire in the container; the host one only competes for the sound card and costs ~75 MB |
| `~/.config/labwc/autostart` without `pcmanfm` | Only matters if the desktop is kept |
| Passwordless sudo for `%sudo` (done by hand, not scripted) | Lets tooling manage the Pi over SSH |

Deliberately left alone: `avahi-daemon` (airpipe finds AirPlay speakers through the host's
Avahi), `bluetooth`, `NetworkManager` / `wpa_supplicant`, `docker` / `containerd`.

Boot time was about 85 s of userspace before these changes (NetworkManager 32 s, Docker 22 s).

## Known issues

- Under-voltage was chronic with the Pi Switch in the power path (`0x50005`) and cleared when
  it was bypassed and the screen put on its own supply. `get_throttled` can still show a
  historical `0x70000` after power events; recheck once the ordered 5V/3A supply is fitted.
- journald is volatile on Raspberry Pi OS (`Storage=volatile`), so logs vanish at every
  shutdown. `/var/log/piswitch.log` is the exception.
- `docs/agents/deploy.md` still says Pi 4 / Armbian; this Pi is a 3B on Raspberry Pi OS.
