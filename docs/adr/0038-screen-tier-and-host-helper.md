# A loopback-only screen tier, a root host helper, and a PipeWire output trim for the touchscreen page

Encore can show a Now Playing page (`/screen`) on a display attached to the Pi that runs it
The page must send control commands
(play, skip, volume), set the backlight and power the Pi off, none of which a Read-only
Token page may do, and it must not hand those powers to anyone on the network.

## Decisions

**1. A screen tier.** The server mints a random per-boot `screenToken` and embeds it in
`/screen`. `resolveAuth` grants the **control** tier for it only when `isLocalRequest(req)`
holds: the peer is loopback, no `Forwarded`/`X-Forwarded-*`/`X-Real-IP` header is present and
`Host` is a loopback name. A reverse proxy on the same host therefore never qualifies. `/screen`
and `/api/screen/*` answer 404 to anything else, so the page's existence is not advertised.
The token is never persisted, so a stolen copy dies at restart.

**2. The page never touches the host.** Brightness and power go
`page -> /api/screen/* -> Encore -> unix socket -> encore-screend`. The helper (host root,
Python stdlib, `deploy/screen/`) accepts only `get`, `brightness 1-100` and `poweroff`/`reboot`,
one line each, no shell and no client value used as a path or command. The socket directory is
root-only and bind-mounted into the container. The page cannot change `helperSocket` or
`screen.enabled` (the settings route accepts only theme, brightness and the dim/idle options).

**3. Dimming is relative.** One base brightness; dimmed-while-playing is 50% of it, paused 25%,
after one idle minute (all adjustable). Touch, track change or playback start restores 100%. The
logic is framework-free in `src/web/screen-level.js` so the selftests exercise it. A floor
(3%) keeps the panel visible; the first touch while dimmed only wakes the screen.

**4. Output level through PipeWire only.** A per-output gain cut (`audio.output_trims`, dB,
-40..0, half-dB steps) applied as `pw-cli s <node> Props { channelVolumes: [g, g] }` to the
output's PipeWire sink at startup and on every save. The ALSA mixer is not touched (tested on
the HiFiBerry: PipeWire accepts it while ALSA `Digital` stays at 0 dB, so it is a software
gain). A sink whose card is a HiFiBerry defaults to -12 dB because its line output is much
hotter than the 3.5 mm jack. Not re-applied on sink hot-replug yet (follow-up).

**5. Browser on the host.** Chromium runs under `cage` as a systemd unit on the Pi, not in the
container, which keeps the image free of a display stack and `network_mode: host` unchanged.

## Consequences

Anything on the Pi itself that can reach `127.0.0.1` can read `/screen` and take the token, so
the Pi's local users are trusted (they could already read the Config File). Local power
actions need the helper installed; without it the buttons report an error rather than failing
silently.
