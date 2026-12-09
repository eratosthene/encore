# AirPlay 2 output via airpipe, supervised by s6 against the container's PipeWire

Operators want Soloist's audio on Roku TVs and other AirPlay 2 speakers, in sync with a
delayed local output. A spike (`docs/research/roku-audio-options.md`, "Spike result:
airpipe") compared a custom Roku channel over Icecast with [airpipe](https://github.com/kushuh/airpipe)
(Rust, Apache-2.0/MIT, a PipeWire `Audio/Sink` that plays to AirPlay 2 speakers). The
channel drifted (~0.2 ms/s) and varied between starts. airpipe held ~1100 ms behind the
jack with no measurable drift over 10 minutes and recovered by itself after pauses and
Spotify track changes. **We adopt airpipe as the AirPlay 2 output.** Only Rokus that
support AirPlay 2 work; the Roku channel stays the only route for the rest and is out of
scope here.

airpipe's sink has `node.name` `airpipe` (configurable) and description `AirPlay: <speakers>`.
It is an ordinary `Audio/Sink`, so `parseSinks`, the fan-out (ADR-0011) and the per-output
delay (ADR-0013) already handle it. **No change to the output list is needed.** The work is
packaging, supervision, persistence and pairing.

## Decisions

**1. In the image.** Install the release `.deb` for the build arch (`amd64`/`arm64`),
pinned by version and SHA-256 like Snapserver (`ARG AIRPIPE_VERSION`, per-arch hash args,
`sha256sum -c`, `apt-get install` so apt resolves deps, `ldd` assertion on libpipewire).
Pin **0.4.2** (current; over 0.4.1 it only adds a pairing fix and a volume-refusal fix) and
re-run the sync spike once on it. armhf has no release and is unsupported: the build fails
for `arm` with a clear message, and AirPlay is simply absent there. The `.deb`'s systemd
and firewalld files are inert in the container.

**2. As an s6 service.** New longrun `airpipe`, depending on `wireplumber`, running
`airpipe run` with `XDG_RUNTIME_DIR=/run/pipewire` (already `0700`; airpipe refuses a
shared runtime dir and keeps its lock and control socket there) and
`XDG_CONFIG_HOME=/config`. The run script waits for `soloist-sink`, then `exec`s airpipe
only if `config.toml` lists at least one speaker; otherwise it `exec`s `s6-pause`, so a
box with no AirPlay speakers has **no `airpipe` sink and no dead entry in the output
list**. Discovery needs no new mount: airpipe browses via the host's Avahi over the system
bus, which the container already mounts for Snapserver and BlueZ (`/run/dbus`), and
host networking lets speakers reach its UDP 6111/6112. The operator must have
`avahi-daemon` on the host and their firewall must allow UDP 5353/6111/6112 from the LAN;
documented, as with Bluetooth (ADR-0033).

**3. Persistence.** `XDG_CONFIG_HOME=/config` puts airpipe's files at
`/config/airpipe/{config.toml,devices.toml}` on the existing `./config` bind mount, so
pairing keys (in `devices.toml`) survive container recreation and are backed up with
`config.yaml`, which already holds the session secret and web password. No new volume or
compose change. The files are `0600` as airpipe writes them.

**4. Who owns what, and how speakers are chosen.** airpipe's own files are the source of
truth for *which speakers play and how* (ADR-0010 stays true for Encore's own settings).
Encore never writes the TOML by hand: it drives the `airpipe` CLI (`add`, `remove`,
`config set`, `config set-speaker`, `unpair`, `list --json`, `status --json`,
`config --json`), which validates, preserves comments, and, for speaker changes, makes a
running airpipe pick them up live (`reload`). **Which speakers are active is therefore a
per-speaker toggle in the UI** (the speaker list in `config.toml`), applied without
restarting anything and without dropping the sink or glitching other outputs. Restarting
the service (`s6-svc -r`, as `restartSnapserver`) is only needed when the sink must appear
or disappear (the active list goes from empty to non-empty or back) and when latency or
idle settings change, since airpipe reads those at start. The restart drops only the
AirPlay sink; sink polling and `reconcileOutputs` re-link and re-delay it when the node
returns. Which Audio Outputs are *selected* stays in `audio.outputs` (`airpipe` by
`node.name`), like every other sink. Per-speaker trim (`latency_offset_ms`, volume cap)
goes through `config set-speaker`.

**5. Discovery and pairing from the web UI.** The AirPlay section runs
`airpipe list --json` when opened, on a Scan button, and on a slow poll while open
(speakers appear and vanish as they wake, so the list is refreshed, not remembered); each
speaker shows paired / needs pairing / needs password. Encore never starts pairing by
itself: routing audio to an unpaired speaker just shows "needs pairing" with a Pair button.
`airpipe pair <speaker>` makes the speaker show a PIN on its screen and then reads one
line from stdin. Over plain HTTP, `POST /api/airplay/pair` spawns it with piped stdin and
returns once the PIN prompt appears; `POST /api/airplay/pair/pin` writes the PIN, waits
for exit and reports success or the airpipe error; `POST /api/airplay/pair/cancel` kills
it. One pairing at a time, 60 s timeout, Web Session only. (This is deliberately not the
Bluetooth WebSocket prompt flow of ADR-0033: the PIN is read off the TV by someone
already at the page, so a request/response pair is enough.) Speakers with a device
password send it in the same request (`--password`). `docker exec … airpipe pair` also
works. `airpipe unpair` backs "Forget". Pairing needs only discovery and the speaker, not
a running airpipe.

**6. Defaults.** `idle_timeout_secs = 0`: the first 0.5-1 s after any pause is otherwise
lost, which is audible on every Spotify track gap; the cost is ~1.5 Mbit/s of Wi-Fi per
speaker and the speaker staying awake. `latency = "balanced"` (~1000 ms), the measured and
default setting; `low-latency` and `robust` are exposed as a three-way choice but not the
default, since only `balanced` was measured. Encore writes these into a fresh
`config.toml` on first seed only; thereafter the operator's values win. The UI hints that
**the jack delay should be about 1100 ms** (measured offset 1090-1100, 1140 by ear) when
AirPlay is selected; Encore does not auto-set it, since the offset depends on speaker and
latency setting.

## Considered Options

- **Sidecar container for airpipe**: rejected. It would need the PipeWire socket, the
  system bus, host networking and a second image; one more thing to deploy for no
  isolation benefit.
- **Proxy-spawned child (as ADR-0013's filter-chain)**: rejected for the process itself.
  Unlike the filter-chain, airpipe is a long-lived daemon with its own lifecycle and
  single-instance lock, and s6 already supervises PipeWire, Snapserver and WirePlumber.
  The Proxy still drives its CLI.
- **Keeping pairing keys in `/data` or a new volume**: rejected. `/config` is already
  persisted and backed up; a second location splits one operator's state.
- **Encore-owned `audio.airplay` in `config.yaml` rendered into `config.toml`**: rejected
  for now. It duplicates airpipe's validation and creates two sources of truth; driving
  the CLI avoids both. Revisit if `airpipe config` proves too coarse.
- **Per-speaker Audio Outputs**: not possible; airpipe allows one running instance with one
  sink for its whole speaker group (synchronised multi-room). Speakers are instead
  toggled inside the AirPlay section, and individual trim uses `latency_offset_ms`, not
  Encore's per-output delay. Separate sinks would need an upstream change.

## Consequences

- Docker-only, and a no-op wherever ADR-0011 is: no PipeWire graph, no airpipe.
- One AirPlay Audio Output (`airpipe`) and one Encore delay for the whole group; speakers
  are chosen per speaker inside the AirPlay section, not in the output list.
- Risk: airpipe is a single-maintainer project created October 2026, tested by its author
  on one non-Roku speaker, and its latest release is the day of this ADR. We pin
  version and hash, treat upgrades as deliberate bumps, and keep the Roku channel and
  Snapcast routes available. Unverified: runs over an hour, `low-latency`/`robust`,
  Roku sleep/wake, restart repeatability.
- Rokus without AirPlay 2 (e.g. Insignia 55") cannot use it.
- Bluetooth-style status in the UI: speakers not found, needs pairing, and "connected,
  but no sink" are shown as states rather than errors; the badge is not raised.

## Plan

1. **Image:** Dockerfile `.deb` install with pinned hashes, `ldd` check; s6 `airpipe`
   service (`type`, `run`, `dependencies.d/wireplumber`), `chmod`, user bundle entry.
2. **Proxy (`src/airpipe.ts`):** `list`, `status`, config read, add/remove, settings,
   `unpair`, the interactive `pair` runner, all behind an injectable runner (as
   `pipewire.ts`); restart via `s6-svc -r`; first-run defaults (idle 0, balanced);
   tests with a fake runner and fake pair child in `selftest.ts`.
3. **API + wire-contract:** `GET /api/airplay`, speaker toggle, settings, pair/pin/cancel,
   unpair; Web Session only.
4. **Web UI:** AirPlay section in Audio per `DESIGN.md`/`docs/design`, with the 1100 ms
   jack-delay hint.
5. **`parseSinks`:** tag the `airpipe` sink; docs: site requirements (Avahi, firewall).
6. **Verify on the Pi** (with the user's go-ahead): rebuild, pair, 10-minute offset and
   recreate-persistence check.
