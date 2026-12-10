# Touchscreen "Now Playing" (`/screen`): implementation plan

Status: **plan for review; implementation started on 2026-12-09** (the user asked to
write this, then build, and went away; everything below is therefore reversible, uncommitted
work on the working tree). Research and measurements are in
`docs/research/touchscreen-now-playing.md`; this file is the build plan.

Target hardware: the test Pi in this folder's README (Pi 3B 1 GB, official 7" 800x480 DSI
touchscreen on `DSI-1`, HiFiBerry DAC+, Pi Switch bypassed, boots to console).

## Goal

A kiosk page at `http://127.0.0.1/screen` on the Pi's own display, served by Encore, showing
album art, title/artist, progress, full transport controls, synced lyrics on demand, and
local controls: dark/light theme, backlight, DAC output level, soft power-off/reboot.

## Decisions (from the research session)

- Kiosk: Chromium under `cage` as a systemd service on the **host**; Encore stays in its
  host-networked container with no display access.
- Page: new Vite entry `screen.html` (small bundle, no router/session gate), like `/listen`.
- Auth: a **loopback-only "screen tier"**. `/screen` is served only to a local request
  (peer is loopback, no proxy headers, loopback `Host`) and embeds a per-boot random token
  held in memory. That token gives the control tier on the WebSocket (so transport buttons
  work) and gates `/api/screen/*`. It never works from a non-loopback peer.
- Backlight and power: a tiny **root host helper** with a unix socket and a fixed
  whitelist (`brightness N`, `poweroff`, `reboot`). Encore reaches it through a bind-mounted
  directory. The page never talks to the helper.
- DAC level: **PipeWire only, no ALSA mixer** (user preference). Encore sets a per-output
  gain on the output's PipeWire sink node (`channelVolumes` via `pw-cli`). Tested on the
  Pi: PipeWire accepts it on the HiFiBerry sink (node name
  `alsa_output.platform-soc_sound.stereo-fallback`) and the ALSA `Digital` control is not
  touched, so it is a software gain in PipeWire. Default **-12 dB for the HiFiBerry**,
  0 dB for everything else; slider -40..0 dB. No separate volume ceiling.
- Brightness: one **base** brightness (percent); **dim 50%** of base after **1 minute**
  with no touch/track change while playing, **idle 25%** of base while paused/stopped; track
  change, touch, or play restores 100% of base. Never off. Lyrics showing holds 100%.
- Lyrics: toggle button; no match, or lookup failure, shows "No lyrics" / "Lyrics
  unavailable" and the toggle switches itself back off. Darkened art background (opacity
  scrim only), heavy overlay effects not used.
- Power-on switch: out of scope (the user will do it).

## Work breakdown

### A. Server (`src/`)

| File | Change |
| --- | --- |
| `src/screen.ts` (new) | `isLocalRequest(req)`, per-boot `screenToken`, `screenTokenValid()`, helper-socket client (`helperRequest`), brightness math, input validation (clamp 0-255, whitelisted power actions) |
| `src/auth.ts`, `src/wire-contract.ts` | Add `screen-token` to `ClientAuth`; `resolveAuth` returns `control` for the screen token only when `isLocalRequest(req)` |
| `src/config.ts` | New `screen` section (`enabled`, `theme`, `brightness`, `dimPercent`, `idlePercent`, `idleMinutes`, `helperSocket`) and `audio.outputTrims` (`node.name` -> dB); parse, clamp, serialise, `APPLY_STRATEGY` entries, mask/summary |
| `src/pipewire.ts` | `parseSinks` also returns `id` and a default trim; `applyOutputTrims(cfg, run)` sets sink gain with `pw-cli`; called from reconcile and on demand |
| `src/web.ts` | `GET /screen` (local only, 404 otherwise, embeds token + settings); `GET /api/screen/state`, `PUT /api/screen/settings`, `PUT /api/screen/brightness`, `PUT /api/screen/trim`, `POST /api/screen/power`; all require `isLocalRequest` + the screen token |
| `src/selftest.ts` | Local-request rules, token tiers, API validation and auth, brightness math, config parse/round-trip, trim math and sink parsing, helper protocol |

### B. Web UI (`src/web-vue/`)

| File | Change |
| --- | --- |
| `vite.config.ts` | Add `screen` entry |
| `screen.html`, `screen.ts` | Entry (token + settings bootstrap placeholder, dark default) |
| `composables/usePlayback.ts` | Use the bootstrap token on the WebSocket when present |
| `pages/Screen.vue` | Face (art, title/artist via `Marquee`, seek, transport, shuffle/repeat, volume), top icon row, lyrics mode, wake/dim logic |
| `components/screen/*` | `ScreenSheet.vue` (Display / Sound / Power tabs), `HoldButton.vue` (hold-to-confirm) |
| `pages/Audio.vue` | Per-output "Output level (dB)" control next to the delay field |
| `pages/settings/SettingsScreen.vue` + router | Enable, theme, dim/idle levels and delay |

### C. Host kit (`deploy/screen/`)

- `encore-screend.py` + `encore-screend.service`: root helper, unix socket
  `/run/encore-screen/helper.sock`, backlight path auto-detected from `/sys/class/backlight`.
- `encore-kiosk.service`: `cage -s -- chromium --kiosk ... http://127.0.0.1/screen` on tty7,
  `Restart=always`, ordered after the Encore container.
- `install.sh`, `README.md`: install, enable, uninstall.
- `docker-compose.yml` (repo): optional `/run/encore-screen:/run/encore-screen` mount, commented.

### D. Docs

ADR-0037 (screen tier and host helper), a user doc page, and updates to the research doc.

## Deploy and verify

1. `npm ci`, `npm test` (typecheck + selftest) locally.
2. rsync the tree to `~/encore/build` on the Pi, `docker build -t encore:screen` there.
3. Point the Pi's compose at `encore:screen`, add the helper socket mount, `docker compose up -d`.
4. Install the host kit, start the helper and the kiosk on `/screen`.
5. Verify from the Pi: health, `/screen` returns 200 to loopback and 404 to the LAN IP, the
   WebSocket works, trim applied (`pw-dump`), brightness set, headless Chromium screenshot at
   800x480, kiosk unit active.

## Risks and things deliberately not done

- **Pi 3 memory.** Chromium plus Encore leaves a little over 400 MB free; the page must stay
  light (no blur/`backdrop-filter`, few animations).
- **Not visually verified on the real panel while the user is away**; I use a headless
  Chromium screenshot at 800x480 as a stand-in.
- No hardware power-on switch, no ALSA mixer control, no volume ceiling.
- No design mockup was written first (project rule says new surfaces get one in
  `docs/design/`); the page is built straight to `DESIGN.md` tokens and should be reviewed
  against them.
- The loopback gate trusts that nothing on the Pi forwards remote traffic to `127.0.0.1`
  without setting forwarded headers.
- Everything is uncommitted on branch `local-hardware`.
