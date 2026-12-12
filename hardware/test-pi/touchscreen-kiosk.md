# Touchscreen kiosk on the test Pi

What was set up on the Pi to show Encore's `/screen` Now Playing page on the 7" touchscreen,
so it can be rebuilt or undone. The generic, reusable parts (the helper, the kiosk unit, the
udev rule and their installer) live in the Encore repo under `deploy/screen/` and are
described by ADR-0037; this file records what is particular to this Pi. The design research
is in `docs/research/touchscreen-now-playing.md`, the build plan in `screen-plan.md`.

## Hardware as it stands

- Raspberry Pi 3B Rev 1.2, about 954 MB RAM, Raspberry Pi OS trixie (64-bit), boots to the
  console (`multi-user.target`, see `tuning/`).
- Official-style 7" 800x480 DSI touchscreen: connector `DSI-1`, touch controller `ft5x06`
  (`10-0038`), backlight `/sys/class/backlight/10-0045` (max 255, `bl_power` 0 = on).
- HiFiBerry DAC+ (`hifiberry-dacplus`), PipeWire sink
  `alsa_output.platform-soc_sound.stereo-fallback`.
- **The Pi Switch is bypassed.** Its control wires use GPIO4/GPIO17 and, with it in the power
  path, the Pi and screen showed constant under-voltage. The screen now runs from its own
  supply, the `piswitch` service is **disabled** (left enabled it reboots the Pi continuously
  once the module is removed), and soft power-off is now the Power tab of the `/screen`
  settings sheet. Powering back on is manual. After the supply change `get_throttled` read
  `0x0`; it can still show `0x70000` (under-voltage, frequency cap and throttling happened
  at some point since boot) after power events, so re-check it rather than assume.

## Packages added

`sudo apt install chromium cage seatd` (plus their dependencies). `grim` and `wlr-randr` were
already present. `seatd` is enabled and active. The host's apt lists had been corrupted by an
earlier failed update (zero-size list files and a bad `trixie-security_InRelease`); they were
cleared (`/var/lib/apt/lists/*` and `lists/partial`) and `apt-get update` re-run before the
install worked.

## Files and units added on the Pi

| Path | What | Source |
|---|---|---|
| `/opt/encore-screen/encore-screend.py` | Root helper: backlight and power over a unix socket | `deploy/screen/` |
| `/etc/systemd/system/encore-screend.service` | Runs the helper; socket at `/run/encore-screen/helper.sock` (root-only, directory kept across restarts) | `deploy/screen/` |
| `/etc/systemd/system/encore-kiosk.service` | Chromium under `cage` on `tty7` as `cgraham`; waits for `http://127.0.0.1:80/screen`, restarts if it exits | `deploy/screen/encore-kiosk.service.in`, rendered by `install.sh` |
| `/etc/udev/rules.d/70-encore-kiosk-no-pointer.rules` | Makes libinput ignore the HDMI CEC input (`vc4-hdmi`), so `cage` draws no pointer | `deploy/screen/` |
| `~/.cache/encore-kiosk/` | Chromium profile for the kiosk | created on first run |
| `~/encore/build/` | A synced copy of the repo, used for local `docker build -t encore:screen .` | rsync from the dev Mac |

All three units are enabled, so the kiosk comes back after a power cycle (verified once).
`getty@tty7` is disabled by the kiosk unit's `Conflicts=`.

### The mouse pointer (what did not work)

`cage` draws a pointer whenever the seat has any pointer device and has no option to hide it.
Things that did **not** help: CSS `cursor: none` on the page, and a transparent `XCURSOR`
theme (`XCURSOR_THEME`/`XCURSOR_PATH` were honoured by `cage` but made no difference).
The cause was a pointer device the Pi always has: `libinput list-devices` showed `vc4-hdmi`
(the HDMI CEC remote input, registered as a pointing stick). Ignoring just that device with
the udev rule removes the pointer. A USB keyboard's mouse interface (the "Mini Keyboard
Mouse") would bring the pointer back while plugged in, which is intended: plug a mouse in
for debugging. `sudo libinput list-devices` should list only the touchscreen.

## Encore container changes

`~/encore/docker-compose.yml` gained one volume line so the container can reach the helper:

```yaml
      - /run/encore-screen:/run/encore-screen
```

The image line has moved between `ghcr.io/eratosthene/encore:develop` (the CI-built image of
the fork's `develop`) and a locally built `encore:screen` while features were being tried;
dated backups are `docker-compose.yml.bak` through `.bak5`. Deploy either way as in
`docs/agents/deploy.md`: pull the CI image, or rsync the tree to `~/encore/build`, `docker
build -t encore:screen .` (about 5 minutes on the Pi, 2 to 5 GB of free disk needed; prune old
images first), then `docker compose up -d --force-recreate`. After a new image, restart the
kiosk (`sudo systemctl restart encore-kiosk`) to reload the page.

Encore's own config for the screen (theme, brightness, dim and idle levels) and the DAC output
level (`audio.output_trims`, HiFiBerry default -12 dB, applied through `pw-cli`, never the ALSA
mixer) are in `~/encore/config/config.yaml`.

## Measured on this Pi (cage + Chromium on `/listen`, music playing)

About 426 MB PSS across 10 processes, 417 MB available, swap 48 MB, 56.9 °C, no throttling at
the time, touch working. Check `free -m` after a long run.

## Undo

```
cd ~/encore/build/deploy/screen && ./uninstall.sh   # kiosk, helper, udev rule
```

then remove the compose volume line and `sudo apt remove chromium cage seatd` if wanted.
