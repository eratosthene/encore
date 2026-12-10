# Encore touchscreen kit

Shows Encore's Now Playing page (`/screen`) on a display attached to the Raspberry Pi that runs
Encore: album art, title and artist, progress, transport controls, synced lyrics, and local
controls for theme, backlight, audio output level and soft power off/reboot.

Tested on a Raspberry Pi 3B (1 GB) with the official 7" 800x480 touchscreen and Raspberry Pi
OS Trixie (console boot, no desktop). It should work with any display the Pi's KMS driver
supports; the layout targets 800x480.

## How it fits together

| Piece | Where | Does |
| --- | --- | --- |
| `/screen` page | Encore (in its container) | Served **only** to a request that really comes from the Pi itself; remote clients get a 404. It embeds a per-boot token that grants control (see ADR-0037). |
| `encore-screend` | Host, root | Sets the backlight and powers the Pi off/on request, over a unix socket. Understands exactly three requests (`get`, `brightness N`, `poweroff`/`reboot`). |
| `70-encore-kiosk-no-pointer.rules` | Host, udev | Makes libinput ignore the HDMI CEC pointer so `cage` draws no mouse pointer (see Troubleshooting). |
| `encore-kiosk` | Host, as your user | Runs Chromium full screen inside `cage` (a single-app Wayland compositor) on virtual terminal 7, pointed at `http://127.0.0.1/screen`. Restarts if it exits. |

Encore's container has no display access and keeps `network_mode: host`; the browser runs on
the host. The audio output level (a gain cut applied in PipeWire before the DAC) needs nothing
here: Encore sets it itself.

## Install

1. On the Pi: `sudo apt install chromium cage seatd`.
2. From this folder: `./install.sh` (use `--port N` if Encore is not on port 80).
3. Give Encore access to the helper: add the line below under `volumes:` in the Encore
   `docker-compose.yml`, then `docker compose up -d --force-recreate`.

   ```yaml
         - /run/encore-screen:/run/encore-screen
   ```

4. The kiosk starts by itself once Encore answers. Settings > Touchscreen in the Encore web
   UI has the theme, brightness and dimming options.

Check: `systemctl status encore-screend encore-kiosk` and `journalctl -u encore-kiosk -b`.
Remove: `./uninstall.sh`. A smoke test for the helper that needs no hardware: `./test-screend.sh`.

## Behaviour

- **Brightness:** you set one base brightness. While playing but untouched for a minute the
  screen dims to 50% of it; while paused, 25% of it. A touch, a track change or playback
  starting restores 100%. A touch while dimmed only wakes the screen. It never switches off,
  and lyrics on screen hold full brightness. All of these are adjustable in Settings.
- **Audio output level:** per output, in Settings > Audio Outputs or the Sound tab of the
  screen's settings sheet. A HiFiBerry DAC defaults to a 12 dB cut. It is a PipeWire gain on
  that output's sink, applied at start and on every save; the ALSA mixer is not touched.
- **Power:** the Power tab needs a 1.5 s hold to power off or reboot. Powering back on is
  outside this kit.
- **Lyrics:** the microphone button shows synced lyrics from lrclib.net over the album art. If
  there are none, it says so and switches itself off.

## Troubleshooting

- A mouse pointer shows on the screen: `cage` draws one whenever any pointer device exists and
  cannot hide it (a blank cursor theme and CSS `cursor: none` do not help). On a Pi the HDMI CEC
  input (`vc4-hdmi`) counts as one even with nothing plugged in. `install.sh` installs a udev rule
  that ignores just that device; `sudo libinput list-devices` should then list only the
  touchscreen. A real USB mouse (or a keyboard's mouse interface) still works and shows the
  pointer while plugged in, which is handy for debugging.
- Blank screen, no kiosk: `journalctl -u encore-kiosk -b`. The unit waits for Encore on the
  port; check `curl -i http://127.0.0.1/screen` from the Pi (it must say 200).
- `/screen` is a 404 from the Pi itself: `screen.enabled` is false, or you are reaching it
  through a proxy or with a non-loopback `Host` header.
- Brightness or power buttons report "helper unavailable": the compose mount is missing or
  `encore-screend` is not running.
- Touch lands in the wrong place: the panel's rotation or the touch mapping.
- Memory: Chromium uses roughly 400 MB on a 1 GB Pi. Watch `free -m` after a long run.
