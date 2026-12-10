# Now Playing on a locally attached Raspberry Pi 7" touchscreen

Research only. Nothing in the repo or on the Pi was changed. Date: 2026-12-09.

**Revision (same day):** updated after the user moved the Pi into an enclosure with their own 7" 800x480 display, a working HiFiBerry DAC, a Pi Switch power board (soft-shutdown switch, powering Pi and screen at that point), and a pared-down boot to console. The Pi facts below are from a second read-only SSH check after those changes. The first check (before the changes) found a full lightdm/labwc desktop and no display attached.

**Revision 2 (same day):** the under-voltage problem is **fixed**. Bypassing the Pi Switch (and powering the display from its own supply) cleared it; see section 1.3. The cost is that the Pi no longer has a soft-shutdown switch; a replacement is an open item (section 1.4).

## TL;DR

- **Recommendation:** add a dedicated, compact `/screen` page to Encore (a new Vite entry, like `/listen`), served only to loopback with a per-boot kiosk token that grants the control tier. Show it with a **Chromium kiosk on the host** inside a minimal single-app Wayland compositor (**`cage`**, with a bare labwc session as the fallback), started by a systemd service from the console boot. A small host-side helper handles dimming/blanking through the panel's sysfs backlight. Do **not** put the display in the Encore container.
- **Hardware is now much better known.** The Pi is a **Raspberry Pi 3 Model B Rev 1.2 with 1 GB RAM** (not a Pi 4 as `docs/agents/deploy.md` says). The 800x480 panel is detected on `DSI-1`, touch (`ft5x06`) and the backlight (`/sys/class/backlight/10-0045`) are present, and the HiFiBerry DAC overlay is loaded alongside them. About 680 MB of RAM is free with no desktop running, so Chromium is plausible rather than marginal.
- **Power is fixed:** the under-voltage was caused by the Pi Switch power board in the supply path, not the bricks or cables (three bricks and two cables were tried; bypassing the Switch cleared it). With the Switch out and the display on its own supply, `get_throttled` = `0x0` and the kernel alarm is `0`, so **CPU/thermal measurements are valid again**.
- **Phase 0 is partly done:** Chromium 156 + `cage` are installed and ran `/listen` full screen on the panel with music playing. Touch works. Chromium + cage use about 426 MB (PSS) and the Pi stays throttle-free at ~57 °C (section "Phase 0 results"). Memory is the thing to watch.
- **Agreed scope for `/screen`** (section 5.1): a dark/light toggle like `/listen`, backlight controls, soft power-off/reboot on the touchscreen, and a lyrics toggle (the `/overlay` lyrics over a darkened background), full transport controls, and a DAC output-level control (section 5.2).
- **Soft shutdown:** removing the Switch removed the soft-power-down switch. The user chose a touchscreen power menu (section 5.1). A power-on switch is **out of scope**; the user will handle it separately (section 1.4 keeps the options for reference).
- **Display:** the user's existing original 800x480 panel. Design the page for 800x480 only (a 1280x720 variant is no longer needed).
- **HiFiBerry/power-pin question is resolved:** the display no longer takes 5 V from header pins 2/6 (it has its own supply, and the Pi Switch is out), so the HAT stacking conflict from the first draft does not apply.

## What is actually on the Pi (read-only SSH checks)

Second check, after the user's changes:

| Fact | Value |
| --- | --- |
| Model | Raspberry Pi 3 Model B Rev 1.2 (`/proc/device-tree/model`) |
| OS / kernel | Debian 13 trixie, `6.18.65+rpt-rpi-v8`, aarch64 |
| RAM | 954 MB total, ~678 MB available, 275 MB used, 5 minutes after boot with the Encore container idle. Largest processes: `dockerd` ~99 MB, `node` ~79 MB, `containerd` ~52 MB, `soloist` ~44 MB. |
| Boot target | `multi-user.target` (console). `lightdm` is installed but inactive. Installed: `labwc`, `wlr-randr`, `wlopm`, `brightnessctl`, `wayvnc`, `xserver-xorg-core`. **Not installed:** `chromium`, `cog`, `cage`, `seatd`. |
| Display | `/sys/class/drm/card0-DSI-1` **connected, mode 800x480**; `HDMI-A-1` disconnected. `dtoverlay=vc4-kms-v3d`, auto-detected (no panel overlay in `config.txt`). |
| Backlight | `/sys/class/backlight/10-0045`, `max_brightness` 255, `brightness` 255, `bl_power` 0 (on). |
| Touch | Input device `10-0038 generic ft5x06 (79)` (FocalTech, I2C on the DSI connector). |
| Audio | `dtoverlay=hifiberry-dacplus` loaded; `dtparam=audio=on`; `dwc2,dr_mode=host` and `nospi10` as before. |
| Power | **Fixed.** Before: `get_throttled` = `0x50005` (active under-voltage and throttling) on three different bricks via the Pi Switch. After bypassing the Switch and powering the display separately: `0x0`, alarm `0`, steady for 30 s sampled at idle (up ~1 min). Not yet checked under full load (browser, music, display on the Pi's supply). |
| Containers | `encore-encore-1` (host networking). |

Implication: there is no desktop to strip any more, the display/touch/backlight facts that were unknowns in the first draft are confirmed on the hardware, and there is no browser yet. The Pi still has nothing that could show the page, so the next step is installing a browser and a compositor.

## 1. The display

### 1.1 Which one

| | Original Touch Display (7") | Touch Display 2 (7") |
| --- | --- | --- |
| Resolution | 800x480 landscape | 720x1280 native portrait; run rotated to 1280x720 |
| Touch | Capacitive multitouch, up to 10 points | Capacitive multitouch |
| Link | DSI, 15-way FFC (supplied) | DSI, 15-way to 15-way FFC on Pi 4 and earlier (supplied) |
| Power | 5 V + GND jumper wires from the header, **or** a separate micro-USB supply (do not use both). ~200 mA at 5 V at max brightness | Taken from the host via the GPIO header: red wire to **pin 2 (5 V)**, black to **pin 6 (GND)**. No separate supply |
| Pi 3 support | Pi B+ and later, auto-detected | Pi B+ and later (not Zero), auto-detected |
| Overlay (only if not auto-detected) | `vc4-kms-dsi-7inch` | `vc4-kms-dsi-ili9881-7inch` |
| Status | The docs page does not say it is discontinued or legacy; I could not confirm availability | Current product (released Nov 2024) |

Sources: [Touch Display docs](https://www.raspberrypi.com/documentation/accessories/display.html), [Touch Display 2 docs](https://www.raspberrypi.com/documentation/accessories/touch-display-2.html), [Touch Display 2 announcement](https://www.raspberrypi.com/news/getting-started-with-raspberry-pi-touch-display-2/). The page facts were obtained through a summarising fetch, so re-check exact overlay names and pin numbers against the pages before wiring.

**Resolved:** the user has the original 800x480 panel (confirmed on the Pi: `DSI-1` at 800x480, `ft5x06` touch). Design for 800x480 landscape, using relative units so a later Display 2 (1280x720 after rotation) still works. Fewer pixels also suits a 1 GB Pi 3. The Touch Display 2 comparison above is kept for reference only.

### 1.2 Driver status, rotation, touch, backlight

- **Driver:** both are KMS DSI panels supported in the `vc4-kms-v3d` stack. **Verified on this Pi for the original panel:** it is auto-detected with no panel overlay in `config.txt` (`DSI-1` connected, 800x480).
- **Rotation (desktop session):** Control Centre → Screens → right-click `DSI-1` → Orientation (official docs). Underneath this is a labwc/wlr-randr transform; for a scripted setup, `wlr-randr --output DSI-1 --transform 90` (or 270) is the usual equivalent. For Display 2 you must rotate to get landscape.
- **Console rotation only:** `video=DSI-1:720x1280@60,rotate=<0|90|180|270>` in `/boot/firmware/cmdline.txt` (text console only, not the compositor).
- **Touch orientation:** the DSI overlays take `swapxy`, `invx`, `invy` options (e.g. `dtoverlay=vc4-kms-dsi-ili9881-7inch,invx,invy`). Under a Wayland compositor, rotating the output normally rotates touch with it; labwc can pin a touch device to an output via `<touch ... mapToOutput="DSI-1"/>` in `rc.xml`. I did not confirm this on Trixie/labwc 0.20; test it.
- **Backlight:** **verified:** `/sys/class/backlight/10-0045/{brightness,max_brightness,bl_power}` with `max_brightness` 255 and `bl_power` 0 = on. The `bl_power` off value (4 per forum reports) and whether the unprivileged user can write these files (or needs a udev rule / `brightnessctl`, which is installed) are still untested. Old `rpi_backlight` / `display_lcd_rotate` / `rpi-ft5406` advice in forum threads (2018-2020) is legacy firmware-driver era and should not be followed on trixie.
- **Blanking:** with no desktop session, the Raspberry Pi OS `swayidle`/`wlopm` autostart path does not apply and is not needed. For a music screen, **input-idle blanking is the wrong policy** anyway (music playing with no touches must not blank), so Encore drives its own policy through the sysfs backlight (section 6). Known `wlopm` quirks (fails while a VNC client is connected; `swayidle` can fail to re-blank) are one more reason to prefer sysfs.

### 1.3 Hardware interaction with the HiFiBerry DAC and the power board

Resolved by the user's setup (after the first draft raised these as open questions):

- **Power pins:** the display is fed by its own supply over micro-USB, not from the header, so the pins 2/6 vs HAT stacking conflict is gone.
- **I2C / DAC:** the DSI panel's I2C devices (`10-0038` touch, `10-0045` backlight/controller) enumerate and the `hifiberry-dacplus` overlay is loaded with the display working, so there is no sign of an I2C conflict. Audio output through the DAC (no glitches while the screen is on) has not been tested.
- **Audio:** DSI carries no audio, so there is no sink conflict; `/screen` talks to Encore, not audio.
- **Power quality (resolved):** the Pi reported continuous under-voltage with the Pi Switch in the path (brick, cable, Switch, a short Y cable feeding Pi and display). Swapping bricks (5.2 V/1.8 A, 5.1 V/2.5 A, 2.1 A), swapping cables, lowering the backlight and unplugging the display from the Y cable made no difference; **removing the Switch from the path cleared it** (`0x0`, alarm `0`). So the loss is in the Switch's connectors/circuit, not the supplies. The old Pi Supply page (via the Wayback Machine, which I did not verify) suggests a short 22 AWG cable or wiring the Switch to the header instead of micro-USB; neither was needed once the Switch was bypassed. Note for the future: the display now runs from a separate supply, so adding it back onto the Pi's supply is untested.
- **Without the Switch:** with the Pi Switch's systemd unit disabled (it reboots the Pi continuously when the Switch is absent), power is now cut by unplugging. Do `sudo shutdown -h now` first; yanking power during playback risks corrupting the SD card and Encore's config/Soloist state in `/opt/encore/{config,soloist-data,soloist-cache}`.
- **Wi-Fi after power events:** after the power changes the onboard Wi-Fi once failed to start (`brcmfmac: brcmf_sdio_verifymemory: Downloaded RAM image is corrupted`); a cold power cycle (remove power ~10 s) fixed it and the firmware loaded cleanly. Likely a one-off from the unstable power; watch for a repeat.

### 1.4 Soft power-down (touchscreen menu chosen; power-on out of scope)

The Pi Switch provided a soft-shutdown button; its *power* path is now bypassed. The user would like a better way, via different hardware or a touchscreen button. Options, none implemented or tested here:

| Option | How | Effort | Notes |
| --- | --- | --- | --- |
| **Touchscreen power menu** on `/screen` (**chosen**, see 5.1) | A long-press or confirm-dialog button calls a host-side action (`systemctl poweroff`). Encore runs in a container, so it cannot do this directly. Either the host helper planned in section 6 gets a local-only shutdown request (unix socket or loopback endpoint), or the container calls `org.freedesktop.login1.PowerOff` over the host system bus (the compose file already mounts `/run/dbus` for Bluetooth, ADR-0033; polkit permission from the container is unverified). | S-M | Needs the loopback-only screen tier from section 4 so a LAN client cannot shut the Pi down. Cannot power **on** again; that still needs a hardware step. |
| **`gpio-shutdown` button** | `dtoverlay=gpio-shutdown` (default GPIO3) with a momentary button to ground gives a clean OS shutdown; on a Pi 3, shorting GPIO3 again is documented to wake it from halt. | S | Per Pi docs as I recall them; not verified here. GPIO3 is also I2C1 SCL, so check it against the HiFiBerry HAT (and the DSI display's I2C) before using it; another GPIO can be chosen with `gpio-pin=`. A halted Pi still has 5 V on it, which is safe to remove once the activity LED stops. |
| **Different power board** | A UPS/power-controller HAT or inline board that does soft shutdown plus a proper power path. | M, plus cost | Must have been designed for a Pi 3 and must not recreate the voltage drop of the old Switch. I have not researched specific products; check each against the HiFiBerry stacking and the display supply. |
| **Wire the Pi Switch's power to the header** (per the old page's suggestion) | Use dupont links from the Switch to the header instead of the USB-A/micro-USB path. | S | Unverified: the diagram on the old page did not load, so the pins are unknown. Header pins are covered by the HiFiBerry HAT. Do not wire it without a verified pinout. Note `hardware/test-pi/README.md` says the Switch's *control* wires already use header GPIO4 (pin 7) and GPIO17 (pin 11), with a relay holding the power path; a relay with worn contacts is a plausible source of the voltage drop, which I have not measured. |

A touchscreen button and a physical button are complementary: the screen button shuts down cleanly, and the physical button (or replugging power) turns it on. Whatever is chosen must run a proper shutdown before power is removed.

## 2. Rendering approaches

All numbers below are estimates unless marked measured; I did not run a browser on this Pi. No source I found has a measured Pi 3 Chromium-vs-WPE comparison.

| # | Approach | RAM (est.) | CPU on Pi 3 | Startup | Touch | Crash recovery | Effort | Risk |
|---|---|---|---|---|---|---|---|---|
| A | **Chromium kiosk on host in `cage` (or labwc), loading `/screen`** | ~250-400 MB RSS for a single light tab | Moderate; keep the page static-ish (no blur, no backdrop-filter) | 10-20 s after login | Full (pointer events, native) | autostart + systemd user service / wrapper loop restarts it | M | RAM (1 GB), thermals, under-voltage |
| B | **WPE/cog or small WebKitGTK wrapper** on host | Often reported lighter (WPE ~260 MiB vs Chromium ~390 MiB on a different 1 GB device) | Similar | Similar | Reports of dropped input on Pi-class WPE | Same | M-L | No Pi 3 data; WPE conflicting reports; Debian package/version unverified |
| C | Kiosk in a **second container** | Same as A plus overhead | Same | Slower | Needs `/dev/input` | Docker restart policy | L | Wayland/DRM/seat plumbing inside Docker; fragile |
| D | **Native app** (Qt QML eglfs, SDL2, LVGL) | 30-120 MB | Lowest | 2-5 s | Good | systemd | **XL** | Second UI implementation outside `DESIGN.md` and the web stack; art decode, text shaping, lyrics all new code |
| E | Off-the-shelf kiosk apps (e.g. touchkio) | Electron: heavier than A | Higher | Slower | Good | Built-in | M | Heavier, extra dependency, aimed at Home Assistant |

Notes:

- **Chromium on a 1 GB Pi 3:** the Raspberry Pi kiosk tutorial says Pi 3 with at least 1 GB is the minimum for Chromium/Firefox ([official kiosk tutorial](https://www.raspberrypi.com/tutorials/how-to-use-a-raspberry-pi-in-kiosk-mode/)). With the desktop gone the Pi has ~680 MB available at idle (measured), so a single-tab Chromium at an estimated 250-400 MB fits with some headroom beside Soloist, Node, PipeWire and the Docker daemon. Still measure it: use the existing swap, keep one tab, and add `--enable-low-end-device-mode`/similar flags only after measuring.
- **Compositor, now that the desktop is gone:** `cage` (a single-app Wayland compositor) is the best fit: smallest footprint, starts the one app full screen, and restarts it when it exits. It needs seat/DRM access for a non-root user (`seatd` or logind). The Pi has neither `cage` nor `seatd` installed yet. Fallback: **labwc** (already installed, the Raspberry Pi default) started directly from a systemd service with a kiosk `autostart`; it carries a little more RAM but is the officially exercised path on Pi OS. Both are untested here. Use X only if Wayland touch handling misbehaves. Because the Pi boots to console, the service replaces both lightdm autologin and the desktop autostart file used by the official kiosk recipe.
- **Coexistence with Soloist/PipeWire:** the Encore container owns Soloist and PipeWire (`--pipewire-device soloist-sink`, ADR-0015). A host browser does not open an audio sink for `/screen` (it does not play audio), so there is no contention. Make sure the page never starts an `AudioContext` (that is only `/listen`).
- **Auto-start / recovery:** the official kiosk recipe is `~/.config/labwc/autostart` with a `chromium --kiosk --noerrdialogs --disable-infobars --no-first-run ...` line backgrounded with `&`. On this console-boot Pi, instead use a systemd service (system unit with `User=` and `PAMName=login`/`TTYPath` for seat access, or a `--user` unit with linger) that runs `cage -- chromium --kiosk ... http://127.0.0.1/screen` with `Restart=always`, ordered after the Encore container is up (the page also copes with Encore not being ready: the composable reconnects with backoff up to 15 s). A hung renderer can be caught by a simple watchdog that restarts the unit if `/screen` stops sending a heartbeat.

## 3. Docker implications

- **Where to run the kiosk:** on the **host**. The container has no display stack, no Wayland socket, no `/dev/dri` or `/dev/input`, and it runs `network_mode: host`, so `http://127.0.0.1/` from a host browser reaches Encore directly. A second container with DRM/GPU + input + Wayland socket mounts works in principle but is fragile on Pi OS and gains nothing.
- **Should Encore provide the display?** Encore provides the *page* and the *config*, not the browser. Add `deploy/screen/` (or `docs/` + files) containing: a systemd unit running the kiosk under `cage`, the DPMS/backlight helper (section 6), and an install script. Keep it opt-in and Pi-specific; the container image is unchanged except for the new Vite entry.
- **User steps (to document in the docs site, e.g. `docs/guides/touchscreen.md`):**
  1. Attach the display; confirm `DSI-1` is connected (`cat /sys/class/drm/card0-DSI-1/status`); orientation is already landscape for the original 800x480 panel.
  2. `sudo apt install chromium cage seatd` (none installed yet on this Pi; `brightnessctl`, `wlr-randr` and `labwc` already are) and add the kiosk user to `seat`/`video`/`render`/`input`.
  3. Allow the helper to write `/sys/class/backlight/10-0045/*` (udev rule or `brightnessctl` setuid group).
  4. Install the unit and helper from `deploy/screen/`; enable the `screen` setting in Encore's Settings.
  5. No desktop to remove: the Pi boots to console and lightdm stays disabled.
- **Standalone vs Docker mode (ADR-0015):** the same page works in both. In standalone mode Encore runs on the host, so loopback also holds.
- **Docs note:** `docs/agents/deploy.md` says the test Pi is "a Raspberry Pi 4 (Armbian trixie)"; the live host is a Pi 3B running Raspberry Pi OS trixie. Worth correcting separately (not changed here).

## 4. Authentication and security

How the data flows today: the browser opens a WebSocket to `/` and receives raw Soloist frames, decoded client-side by `readTrack`/`readPlayback`/`readQueue` (`src/web-vue/lib/wire.ts` re-exporting `src/web/frame.js`); `usePlayback.ts` anchors position and interpolates every 500 ms. Commands go back over the same socket as `{type:"command", command, ...}` (`sendCommand` in `usePlayback.ts`). Auth is decided in `resolveAuth()` (`src/auth.ts`): Auth Token or session cookie → `control`; Read-only Token → `readonly`; cookie upgrades must also pass `sameOrigin()`. The Hub drops client→upstream frames from `readonly` clients (`src/hub.ts`, `forward()`; ADR-0008), so a Read-only page can display but **cannot** send play/pause/next/volume.

| Option | Controls work? | Always-on safety | Verdict |
| --- | --- | --- | --- |
| **Session cookie** in the kiosk browser | Yes | Cookie expires after 30 days (`SESSION_MAX_AGE_MS` in `src/session.ts`), so the screen silently turns into a login page; needs a stored password in the kiosk profile | Reject for production; fine only as a Phase 0 spike |
| **Read-only Token** (as `/overlay`, `/listen`) | **No** | Safest, but the screen is display-only | Use for a "view only" mode; otherwise insufficient |
| **Embed the Auth Token in an open page** | Yes | Any LAN viewer could open the page and take full control | Reject (ADR-0008 rejected the same idea) |
| **New local-only kiosk path** (recommended) | Yes | Only reachable from the Pi itself | Chosen |

### Recommended: a loopback-only "screen" tier

- New route `GET /screen` served only when the request is **local**: `req.socket.remoteAddress` is `127.0.0.1`/`::1`/`::ffff:127.0.0.1`, **and** there is no `Forwarded`/`X-Forwarded-*` header, **and** the `Host` header is a loopback name or the Pi's own address. The extra checks matter because ADR-0007 lets operators put a reverse proxy on the same machine; such a proxy would make all remote traffic look like loopback.
- Embed a **per-boot random screen token** (generated at startup, held only in memory) into the served HTML as the overlay/listen pages do (`overlayBootstrap`/`listenBootstrap` in `src/web.ts`, with `<` escaped). The page connects its WebSocket with `?token=…`.
- In `resolveAuth()` accept that token only for loopback upgrades and return `{tier:"control", auth:"screen-token"}`; add `"screen-token"` to the `ClientAuth` union in `src/wire-contract.ts` (this shows up in the Debug clients list). Because it is a token (not a cookie) it is exempt from `sameOrigin()`, which is fine since the loopback gate and secret are the protection.
- Tradeoffs: any local process on the Pi (including other containers on host networking) can fetch `/screen` and get control. On a single-user appliance that equals the trust already given to the Docker socket and the operator. If that is not acceptable, serve the token only to a connection that also presents a kiosk secret stored in a root-only file and passed via a Chromium launch argument; more setup, little extra security.
- Add a **selftest** (`src/selftest.ts`), like the existing read-only-tier assertions: non-loopback request to `/screen` → 404; loopback with `X-Forwarded-For` → 404; screen token from a non-loopback socket → 401; read-only token still cannot inject. Do not weaken the "read-only drops upstream frames" rule.

## 5. Reuse and code changes

What exists in `src/web-vue/`:

- `composables/usePlayback.ts`: WebSocket, anchoring, `sendCommand`. It connects to `/` with the session cookie; change `connect()` to append `?token=` from a bootstrap global when present. Note it is a module singleton, so keep it a drop-in.
- `lib/wire.ts` / `src/web/frame.js`: all frame decoding (`readTrack`, `readPlayback`, `readQueue`, `fmtTime`, `nowMs`, `applyAnchor`).
- `components/MiniPlayer.vue`: transport buttons, volume popover (the popover logic depends on `getBoundingClientRect` and is too small for touch; rebuild controls bigger).
- `components/Marquee.vue`: long title scroll.
- `pages/Landing.vue`: now-playing card with art, seek and volume click handlers (`seek`, `setVolume`, `cycleRepeat`) which can be lifted.
- `pages/Listen.vue` / `lib/overlay-engine.ts`: `fetchSyncedLyrics` (lrclib.net with a localStorage cache) and `currentIndex`; the Listen page's lyric rendering is the closest model for the lyric view.
- `styles/tokens.css`, `useTheme.ts`, `components/LoadingState.vue`, Phosphor icons (ADR-0021).

Why a separate page rather than the main SPA: `Landing.vue` and `AppMenu` carry config loading, router, settings and a sign-in gate. A new Vite entry keeps the bundle small (matters on a Pi 3), avoids the session gate, and follows the precedent of `listen.html`/`listen.ts` in `vite.config.ts` (and ADR-0014's per-surface entries).

Changes I would make:

1. **`src/web-vue/screen.html` + `screen.ts` + `pages/Screen.vue`**, new `components/screen/*` (art, transport, progress, lyrics line, clock). Add the entry to `rollupOptions.input` in `vite.config.ts`.
2. **`src/web.ts`**: `serveScreen()` with the loopback gate and a `__ENCORE_SCREEN__` bootstrap (token, display options); register `/screen` before the session gate near the `/overlay` handler (around line 450). It is deliberately not in `APP_PATHS`.
3. **`src/auth.ts`, `src/proxy.ts`, `src/wire-contract.ts`**: screen-token tier as above; loopback helper in `util.ts`.
4. **`src/config.ts`** (+ `SettingsScreen.vue` or a section in Settings): `screen:` block, per ADR-0010 UI-editable YAML: `enabled`, `idle_blank_minutes`, `ambient` (`clock`/`art`/`off`), `brightness` (day/night/dim), `lyrics_default`. Follow the apply-strategy table (ADR-0022).
5. **`src/web-vue/composables/usePlayback.ts`**: optional token param.
6. **`deploy/screen/`** (or similar): autostart snippet, systemd unit, DPMS/backlight helper, install notes. Docs page.
7. **`src/selftest.ts`**: assertions listed in section 4; a headless check that `/screen` never enters `APP_PATHS`.
8. **`DESIGN.md` / `docs/design/`**: per project rules, create a `docs/design/screen-mockup.html` (800x480; add 1280x720 only if a Display 2 is ever used) before building, and a short ADR (screen tier + kiosk on host).

Layout for 800x480 (a lean sketch, not a spec): left, a ~320 px square album art; right, title (marquee), artist, a thin 10 px progress bar with times, then a row of large touch targets (≥56 px: previous, play/pause, next) and a volume slider; a tap on the art toggles synced lyrics (3 lines, large) and a long press or swipe opens volume/brightness. Avoid `backdrop-filter`, big blurs, and animated gradients on a Pi 3; use a pre-scaled static blurred backdrop or a plain accent tint. Dominant-colour extraction from art via canvas depends on image CORS headers from the CDN, which I did not verify; the safe alternative is the accent colour in `tokens.css`.

Lyrics need internet (lrclib.net via `fetchSyncedLyrics`) and a position source accurate to the audio output; Icecast/Bluetooth delay (ADR-0035) is not a concern for a local screen driven from Soloist's position, but the HiFiBerry/per-output delay (ADR-0013) means lyrics may lead the audible output; expose the existing timing offset.

### 5.1 Agreed feature set for `/screen`

Decided with the user after trying `/listen` on the panel (touch works well; they like `/listen`'s dark-mode button).

| Feature | Design | Reuse | Notes / risks |
| --- | --- | --- | --- |
| **Full transport controls** | Always on the main face: previous, play/pause, next as large (about 64 px) touch targets, plus shuffle, repeat (off/all/one), a tappable seek bar and a volume slider; the transport bar stays visible in lyrics mode too. Disabled with a "reconnecting" hint while the WebSocket is down. | `Landing.vue` already implements all of these over the control socket: `skip_prev`, `skip_next`, play/pause, `seek` (`position_ms`), `set_volume`, `set_shuffle`, `set_repeat_context`/`set_repeat_track` (the `seek`, `setVolume`, `cycleRepeat` handlers). `MiniPlayer.vue` has the compact buttons. Lift the handlers, not the markup, and enlarge the targets. | These all need the control tier, so they depend on the loopback screen token (section 4); a Read-only-Token page could not send them. Play/pause is optimistic in the UI until the next Soloist frame confirms it. Seeking on a 10 px bar is fiddly by touch, so make the touch target taller than the drawn bar and show the time under the finger while dragging. Volume is Soloist's volume; with the HiFiBerry the DAC's own ALSA volume is a separate thing, which I have not checked. |
| **Dark / light toggle** | A sun/moon button as on `/listen` (`Listen.vue` line ~282). | `composables/useTheme.ts` and the `:root[data-theme="dark"]` token set. | `useTheme` stores the choice in `localStorage` (`soloist-theme`). The Phase 0 Chromium profile lives in `/tmp`, so it would reset on every reboot. Either use a persistent `--user-data-dir`, or (better) keep the choice in the Encore config (`screen.theme`) so it also survives a browser reinstall and can be set from Settings. Default to dark for a screen that is always on. |
| **Backlight control** | A brightness slider (and presets such as night/day) in a small panel; Encore writes it through a host helper. | New. The path `/sys/class/backlight/10-0045/brightness` (0-255) is verified. | The container cannot write host sysfs. The helper (below) does it. Clamp to a minimum (for example 10) so the user cannot black out the only control surface. The slider sets the **base** brightness; the dimmed (default 50%) and idle (default 25%) levels are percentages of it, with a 1-minute delay and a restore to 100% on track change or touch (section 6). Persist as `screen.brightness` (base), `screen.dim_percent`, `screen.idle_percent`, `screen.idle_minutes`, and re-apply at boot. |
| **Soft power-off / reboot** | A "System" sheet behind a small power icon, never on the main face. Each action needs a hold-to-confirm (about 1.5 s) or a two-step dialog, because accidental touches are likely on a wall-mounted screen. Show a "shutting down" state. | New; follows the `.confirm` dialog style in `docs/design/`. | Cannot power the Pi **on** again; the user has put a power-on switch **out of scope** and will handle it separately. Only reachable through the loopback screen tier; never from a LAN session or token. |
| **Lyrics toggle** | A lyrics button switches the main face to synced lyrics over the album art, which is darkened by a scrim so the text stays readable at any art. | `fetchSyncedLyrics` and `currentIndex` (`lib/overlay-engine.ts`, lrclib.net with a localStorage cache); styling from the operator's Overlay Config (font, colours, line count, `timingOffsetMs`) already delivered to pages by `src/web.ts`. The lyrics panel in `Listen.vue` (lines ~374-410) is the closest existing component. `Lyrics.vue` already calls the overlay engine's `mountPreview` from the SPA, so the vanilla engine can be bundled into a Vue page. | Needs internet (lrclib) and a position source; use Soloist's position as `/overlay` does. **Keep it cheap on a Pi 3:** darken with a plain translucent scrim (opacity only, no blur or `backdrop-filter`), and disable the overlay's heavy effects (`glow`, `shimmer`, `sparkles`, `neon`, `glitch`) on this page. **Decided:** if lrclib has no match for the current track, turning lyrics on shows a short "No lyrics" message and the toggle switches itself back off (the face is unchanged). Treat a failed lookup (offline) the same way, with the message "Lyrics unavailable". Cache hits live in localStorage, so the same `/tmp` profile caveat applies. |

**The host helper** (new, in `deploy/screen/`): a tiny root-owned service with a fixed whitelist, started by systemd and listening on a unix socket:

- `set_brightness N` (0-255, clamped), `get_brightness`
- `poweroff`, `reboot` (runs `systemctl poweroff|reboot`)
- nothing else, no shell, no paths from the caller.

Encore reaches it by one of two routes; the first is my recommendation:

1. **Mount the socket into the container** (a compose change: `/run/encore-screen.sock`), and have Encore expose loopback-only `POST /api/screen/brightness` and `POST /api/screen/power`, gated by the screen token (section 4). The page never talks to the helper directly, and every call passes through the existing auth and logging.
2. Helper listens on a loopback TCP port and the page calls it directly. Rejected: a second listener to secure, CORS/Origin handling, and no shared auth.

In standalone mode (Encore on the host) the same unix socket works without a container mount. D-Bus `login1.PowerOff` from the container (the compose file already mounts `/run/dbus`) is an alternative for power only, but it is unverified under polkit and does nothing for brightness.

**Layout at 800x480:** album art left, title/artist/progress/transport right, as sketched above. The transport row (previous, play/pause, next, with shuffle/repeat) sits under the title, with the seek bar above it and volume beside it. A thin top-right row of 44 px icon buttons: theme, lyrics, brightness, power (the last two open sheets). Lyrics mode replaces the art/controls with 3-5 large lyric lines over the darkened, full-bleed art, with a small transport bar and the same icon row. Mock this in `docs/design/screen-mockup.html` first, per the project's design rules.

**Added server changes:** `config.ts` gains `screen.theme`, `screen.brightness`, `screen.lyrics_default`, `screen.idle_*` (ADR-0010, UI-editable); `web.ts` gains the two loopback-only API routes; `selftest.ts` asserts that they reject non-loopback callers, require the screen token, and reject out-of-range brightness; the helper gets its own tests where it can (the whitelist parser). The existing risk statement stands: any local process on the Pi can reach the screen tier, which on a single-user appliance equals trust already given to the Docker socket.

### 5.2 DAC output level (HiFiBerry louder than the 3.5 mm jack)

The user noticed the HiFiBerry is much louder than the Pi's 3.5 mm output and wants a way to control it so the receiver is not overdriven. Read-only checks on the Pi (nothing changed):

- The DAC is ALSA card 2, `sndrpihifiberry` (`snd_rpi_hifiberry_dacplus`, a PCM512x chip). Its mixer has `Digital` (0-207 steps, currently **207 = 0.00 dB**, 100%), `Analogue` (0-1, currently 1 = 0.00 dB, which is the loudest of its two settings) and `Analogue Playback Boost` (off).
- So both hardware gains are at their **maximum**. Inside Encore's PipeWire the Soloist sink and the output are at 1.00, so nothing in the chain turns it down. A DAC line output at full scale is typically much hotter than the Pi's on-board headphone output; I did not measure levels, so treat that explanation as likely, not proven.
- Soloist's volume (`set_volume`, what the `/screen` slider sends) is a software level on top of this. It can reach 100% and then hits the full-scale line level.

**Which volume is which (clarified with the user):** Soloist has its own volume (Spotify Connect's volume, set by `set_volume`), and that is what every Encore slider controls. It is separate from the hardware mixer: during playback the `Digital` control still reads its maximum (207), so Soloist's volume is not touching it. This is my inference from that observation, not something I confirmed in Soloist's code. The hardware trim below is therefore a **second, independent, fixed level** that sits underneath whatever the sliders and the Spotify app do.

**Decision (user): start with a hardware trim, default -12 dB, adjustable with a slider.** No other volume limiters.

- **What it is:** the ALSA `Digital` control on card `sndrpihifiberry`. It moves in 0.5 dB steps (0 to 207, where 207 is 0 dB), so -12 dB is value **183**. It can only cut, not boost, so the slider's range is roughly -40 dB to 0 dB, with the default at -12 dB. (The `Analogue` control is a separate 6 dB step I would leave alone.)
- **Where the slider lives:** Settings > Audio, on the HiFiBerry output row, and optionally on a sheet in `/screen`. It is labelled in dB, with a note to set it by ear and by the receiver's input meter.
- **How Encore sets it:** the container already has the host's `/dev/snd` (including `controlC2`) and runs as root, so **no host helper is needed** for this. The Encore image has no `amixer` today, so either add `alsa-utils` to the image or have the proxy set the control through PipeWire/WirePlumber; I did not test which works. Encore stores `audio.dac_trim_db` in the Config File (ADR-0010) and re-applies it at startup (the host's `alsa-restore` service is "static" and the state file is only written at shutdown, so do not rely on it).
- **Why the first-boot case matters:** until Encore applies it, the DAC is at 0 dB after any reboot, so apply the stored value as early as possible, and default to -12 dB on a fresh install so the first play is safe.

**Dropped, at the user's question:** a separate "volume ceiling in Encore" and a "safe boot default" level. The ceiling would only cap the sliders, while the trim already lowers the whole chain, including the Spotify app's own volume and any other source. With the trim in place the ceiling gives no extra protection, so it is not planned. If the trim turns out to leave too little range or too much, change the trim, not the slider.

Not verified: the real level difference between the two outputs, the dB-per-step of `Digital` on this board (0.5 dB per step is the PCM512x datasheet value as I recall it, so check with `amixer -c 2 sget Digital`, which prints the dB at the current step), whether PipeWire in the container ever writes the hardware mixer, whether `alsa-utils` or the PipeWire route works from the container, and whether Encore's Audio Outputs rows (ADR-0011/0013) have a per-output control to extend.

## 6. Burn-in, idle behaviour, brightness, ambient mode

- LCD (these panels) has no real burn-in but does age backlight and draw power, and a static high-contrast layout can ghost slightly; the cheap mitigation is dimming and blanking.
- **Policy (user-defined, relative to the user's own brightness):** the user sets one brightness (the base, 100%) with the slider. The screen then moves between three levels as a **percentage of that base**, so changing the base moves them all:

  | State | Level | When |
  | --- | --- | --- |
  | Active | 100% of base | A track just started or changed, a touch, play pressed anywhere, or lyrics are showing |
  | Dimmed while playing | 50% of base (default, adjustable) | Playing, but **1 minute** with no touch and no track change |
  | Idle | 25% of base | Paused or stopped, for the same **1 minute** (default, `screen.idle_minutes`) |

  A track change restores 100% and restarts the one-minute timer. A touch while dimmed restores 100% and the tap itself is swallowed, so the first tap only wakes the screen. Never fully off. A floor (for example raw 10 of 255) stops 25% of a low base from going black. Backlight response is not linear to the eye, so 25% of the raw value may look brighter than expected; tune the defaults on the real panel. While lyrics are shown I would not dim at all, since dimming makes them harder to read; this is a suggestion, not a decision. The three percentages and the delay are UI-editable settings (ADR-0010).
- **How:** the page already sees all state, but a browser cannot switch a panel off. A tiny host helper (shell or Node, in `deploy/screen/`) connects to the Pi's own Read-only socket, tracks `playing`, and writes `/sys/class/backlight/10-0045/brightness` (0-255, verified present) and `bl_power`. No compositor or `wlopm` involvement. A touch-wake path is needed because a panel with `bl_power` off still delivers touch events (the `ft5x06` controller is separate) but the user cannot see where to tap; the safer approach is **dim to a low brightness** first and power off only after a long timeout, waking on a touch event (the helper can read `/dev/input` for the `ft5x06` device) or on a play event. These behaviours are untested on this panel.
- **Brightness control:** sysfs `brightness` (0-255, path verified) written by the helper; expose a slider in the screen page via a small authenticated-by-loopback `POST /api/screen/brightness` that Encore forwards to the helper (a unix socket or file the helper watches), since the container cannot write host sysfs by default. Alternative: keep brightness a config value the helper reads from the Config File.
- **Ambient / clock mode:** a large clock (and date) in the DESIGN.md colours with minimal motion, shifting position a few pixels every minute to spread wear; show only when not playing. Nice extra: weather is out of scope.

## 7. Ranking and recommendation

| Rank | Option | Effort | Risk | Notes |
| --- | --- | --- | --- | --- |
| 1 | **Host Chromium kiosk (cage; labwc fallback) showing new loopback-only `/screen` page; host helper for sysfs dimming** | M (~4-6 days incl. design mockup, selftests, docs) | Low-Medium: 1 GB RAM (~680 MB free) | Reuses Vue/WS stack, matches DESIGN.md, easiest to maintain |
| 2 | Same page in a lighter host browser (WPE/cog or WebKitGTK wrapper) if Chromium is too heavy | +2-3 days on top of 1 | Medium-High: no Pi 3 data, input quirks | Pure fallback; page is unchanged |
| 3 | Zero-code spike: kiosk browser on `http://127.0.0.1/` with a saved session | XS | Low | Throwaway; 30-day cookie, not touch-sized, but validates hardware, RAM, rotation |
| 4 | Kiosk in a second container | L | High | Plumbing cost with no benefit |
| 5 | Native Qt/SDL/LVGL app | XL | High | Lowest RAM, but a second UI to maintain outside the web design system; only worth it if Chromium proves unusable on the Pi 3 |
| 6 | Off-the-shelf Electron kiosk | M | Medium | Heavier than Chromium; Home-Assistant-oriented |

### Rough plan

0. **Phase 0 (hardware spike):** *mostly done*, see Phase 0 results below. Remaining: a longer soak for memory growth, a persistent systemd service that starts at boot, and a crash-recovery test. Decision so far: stay with Chromium.
1. **Design (1 day):** `docs/design/screen-mockup.html` for 800x480 covering the face, lyrics mode, brightness sheet and power sheet (add 1280x720 only if a Display 2 is ever used); confirm with the maintainer; ADR for the screen tier and the host helper.
2. **Server (1.5 days):** screen token + loopback gate, `screen:` config block, `/api/screen/{brightness,power}`, selftests.
3. **Host helper and kit (1.5 days):** the whitelisted helper and its unix socket (compose mount), kiosk systemd unit, brightness persistence and boot re-apply, install doc; optionally a physical power-on button (section 1.4).
4. **Page (3 days):** `screen.html`, `Screen.vue`, big controls, theme toggle, lyrics mode with the darkening scrim, brightness and power sheets, ambient clock; token param in `usePlayback`.
5. **Soak (½ day):** a day of playback; watch memory, temperature and throttling.

### Phase 0 results so far

First run on the real panel, on 2026-12-09, after the power fix. **Method:** `cage` + Chromium started as a transient systemd unit on its own virtual terminal; Chromium loaded `http://127.0.0.1/listen` (the existing open Listener page, not the planned `/screen`) with a throwaway profile in `/tmp`. A track was playing. Samples were taken about a minute after launch.

```bash
sudo systemd-run --unit=encore-screen-test --uid=cgraham --gid=cgraham \
  -p PAMName=login -p TTYPath=/dev/tty7 -p TTYReset=yes -p TTYVHangup=yes \
  -p TTYVTDisallocate=yes -p StandardInput=tty-fail \
  -p StandardOutput=journal -p StandardError=journal \
  -E XDG_RUNTIME_DIR=/run/user/1000 \
  /usr/bin/cage -s -- /usr/bin/chromium --kiosk --ozone-platform=wayland \
  --user-data-dir=/tmp/encore-screen-profile --no-first-run --noerrdialogs \
  --disable-infobars --password-store=basic --disable-session-crashed-bubble \
  http://127.0.0.1/listen
# stop: sudo systemctl stop encore-screen-test
```

| Metric | Result |
| --- | --- |
| Worked | Page rendered full screen on `DSI-1`; **touch works** (user-confirmed); `cage` got seat access through a logind session on tty7 with no extra seatd setup; nothing but "session opened" in the journal |
| Power | `get_throttled` `0x0`, under-voltage alarm `0` |
| Temperature | 56.9 °C |
| CPU | 84% idle overall; busiest Chromium processes about 13% and 8% of one core; `soloist` ~9%, `snapserver` ~7%, `pipewire` ~3% |
| Chromium + cage memory | **~426 MB PSS** across 10 processes (a naive RSS sum reads 904 MB because it double-counts shared pages) |
| System memory | 417 MB available of 954 MB (about 640 MB available before launch); swap 48 MB used of 954 MB; `kswapd` ~4% CPU, so mild memory pressure |

Reading: Chromium fits, but it is a little above my 250-400 MB estimate and leaves under half a gigabyte of headroom, so keep `/screen` lean (one tab, no heavy blur or animation) and re-measure after an hour or two of playback. `/listen` is heavier than `/screen` should be (public Listener page with the stream player and lyrics), so these are worst-case-ish numbers for the page, not for a trimmed one. Not yet measured: long-run memory growth, boot-to-picture time, crash recovery, behaviour under Icecast encoding plus lyrics, and the Pi's total power draw.

## 8. What I could not verify

- Whether the original panel is still on sale (the user already owns one).
- Now confirmed on the Pi: DSI detection, 800x480 mode, `ft5x06` touch device, backlight sysfs path, and the DAC overlay loading alongside the display. Still **unverified**: touch coordinate mapping under cage/labwc, `bl_power` off value and write permissions, wake-from-dim by touch, and DAC audio quality with the screen on.
- Long-run Chromium memory growth, boot-to-picture time and crash recovery on this Pi (one minute of `/listen` with music was measured, see Phase 0 results). Whether the trimmed `/screen` page uses noticeably less than `/listen`.
- Touch coordinate mapping looked right to the user on `/listen` (no offset reported), but multi-touch, long press and edge targets are untested. `cage` ran through a logind session; a persistent systemd service (rather than `systemd-run`) and starting at boot are untested.
- The Pi docs page details for both displays were read through a summarising fetch; verify overlay names and pins against the pages if a Display 2 is ever used.
- Album-art CORS headers for colour extraction; lrclib reachability from the Pi.
- Debian `cog`/WPE availability on trixie arm64.

## Sources

- [Raspberry Pi Touch Display docs](https://www.raspberrypi.com/documentation/accessories/display.html)
- [Raspberry Pi Touch Display 2 docs](https://www.raspberrypi.com/documentation/accessories/touch-display-2.html)
- [Getting started with Touch Display 2](https://www.raspberrypi.com/news/getting-started-with-raspberry-pi-touch-display-2/)
- [Raspberry Pi kiosk tutorial](https://www.raspberrypi.com/tutorials/how-to-use-a-raspberry-pi-in-kiosk-mode/)
- [Raspberry Pi configuration docs (screen blanking)](https://www.raspberrypi.com/documentation/computers/configuration.html)
- [labwc and wlopm blanking issue](https://github.com/labwc/labwc/issues/2279)
- [Screen blanking in labwc write-up](https://doesmycode.work/posts/screen-blanking-labwc/)
- [Backlight DSI Solace (idle-dim for the official display)](https://forums.raspberrypi.com/viewtopic.php?p=2380893)
- [WPE/cog on Pi 3 research notes](https://github.com/osterbergsimon/calvin/pull/135)
- [Kiosk tutorial does not work with labwc (forum)](https://forums.raspberrypi.com/viewtopic.php?t=378883)

## Appendix: notes from `hardware/test-pi/` (written by the other session)

The other session recorded the Pi's changes from stock Raspberry Pi OS in `hardware/test-pi/` (README, `piswitch/`, `tuning/`). Points that bear on this work:

- **`gpu_mem=16`** is set (default was 76 MB). With `vc4-kms-v3d` Chromium's GPU memory comes from CMA, not `gpu_mem`, so this should be fine, but if Chromium shows GL/GPU errors or a black screen, check this and the CMA size first.
- **Host PipeWire/WirePlumber are masked** (Encore runs its own in the container), and cups, NFS, VNC and desktop portals are disabled. The kiosk must not depend on any of them, and `/screen` does not need host audio.
- **Boot to console** is deliberate (`multi-user.target`, about 230 MB saved), and it is what the `cage` systemd-service design assumes.
- **Pi Switch control wires use GPIO4 (pin 7) and GPIO17 (pin 11).** The soft-shutdown options in section 1.4 must avoid those pins. GPIO3 (the `gpio-shutdown` default) is not used by the Switch.
- **Stale entry:** that README's "Known issues" still lists the chronic under-voltage with the original supply. It is now resolved by bypassing the Switch's power path (section 1.3); the README was not edited.


## Decision update: PipeWire-only output level, settings sheet (build started)

- **Output level is PipeWire, not ALSA.** The user asked to avoid the ALSA bridge. This replaces the `Digital`/`alsa-utils` wording in section 5.2. Tested on the Pi: `pw-cli s <sink id> Props '{ channelVolumes: [ g, g ] }'` with g = 10^(dB/20) is accepted (0.251 for -12 dB), and the ALSA `Digital` control stays at 207 (0 dB), so it is a software gain on the sink. It was restored to 1.0 after the test. Default -12 dB for HiFiBerry sinks; slider -40..0 dB. Config key `audio.output_trims`.
- **`/screen` has a settings sheet** (Display, Sound, Power tabs) opened from the top-right icon row, in addition to the theme and lyrics buttons.
- **Dim defaults confirmed:** 50% of base while playing after 1 minute, 25% when paused, all relative to the user's base brightness.
- The build plan is `hardware/test-pi/screen-plan.md`; the design record is ADR-0037; the install kit is `deploy/screen/`.
