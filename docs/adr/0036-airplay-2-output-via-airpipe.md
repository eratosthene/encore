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

**4. Who owns what.** airpipe's own files are the source of truth for *which speakers
play and how* (ADR-0010 stays true for Encore's own settings). Encore never writes the
TOML by hand: it drives the `airpipe` CLI (`use`, `config set`, `config set-speaker`,
`unpair`, `list --json`, `status --json`), which validates and preserves comments, and
restarts the service with `s6-svc -r` to apply (`restartSnapserver` precedent). The
restart drops only the AirPlay sink; the Proxy's existing sink polling and
`reconcileOutputs` retry then re-link and re-delay it when the node returns. A brief
AirPlay glitch on Save is accepted, as in ADR-0013. Which Audio Outputs are *selected*
stays in `audio.outputs` (`airpipe` by `node.name`), like every other sink.

**5. Pairing from the web UI.** `airpipe pair <speaker>` makes the speaker show a PIN and
then reads one line from stdin. The Proxy spawns it with piped stdin, sees the
`Enter the PIN shown by` prompt, pushes a prompt to the requesting browser session, and
writes the PIN back; this reuses the Bluetooth pairing prompt flow (ADR-0033: Web
Session only, prompts over the App-Control WebSocket, cancel and timeout included).
Speakers with a device password use `--password`. The same child works from a CLI inside
the container (`docker exec … airpipe pair`), which stays supported. Pairing is one-time
per speaker; `airpipe unpair` backs "Forget". Pairing works with airpipe stopped (it only
discovers and talks to the speaker), so a first-time pair does not need the sink.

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
- **Per-speaker Audio Outputs**: not possible; airpipe exposes one sink for its whole
  speaker group (synchronised multi-room). Individual trim uses `latency_offset_ms` per
  speaker, not Encore's per-output delay.

## Consequences

- Docker-only, and a no-op wherever ADR-0011 is: no PipeWire graph, no airpipe.
- One AirPlay Audio Output (`airpipe`) and one Encore delay for the whole group.
- Risk: airpipe is a single-maintainer project created October 2026, tested by its author
  on one non-Roku speaker, and its latest release is the day of this ADR. We pin
  version and hash, treat upgrades as deliberate bumps, and keep the Roku channel and
  Snapcast routes available. Unverified: runs over an hour, `low-latency`/`robust`,
  Roku sleep/wake, restart repeatability.
- Rokus without AirPlay 2 (e.g. Insignia 55") cannot use it.
- Bluetooth-style status in the UI: speakers not found, needs pairing, and "connected,
  but no sink" are shown as states rather than errors; the badge is not raised.

## Plan (after approval)

1. **Image:** Dockerfile `.deb` install with pinned hashes, `ldd` check; s6 `airpipe`
   service (`type`, `run`, `dependencies.d/wireplumber`), `chmod`, user bundle entry.
2. **Seed:** first-run `config.toml` defaults (idle 0, balanced) in the run script or a
   Proxy startup step.
3. **Proxy (`src/airpipe.ts`):** `list`, `status`, `use`, `config set`, `unpair`, and the
   interactive `pair` runner behind an injectable runner (as `pipewire.ts`); restart via
   `s6-svc -r`; tests with fake runner and fake pair child.
4. **API + wire-contract:** `GET /api/airpipe` (speakers, paired, needs-pairing, running,
   latency), actions to set speakers/latency, pair/unpair, prompt stream mirroring
   `bluetooth_prompt`; Web Session only.
5. **Web UI:** AirPlay section in Audio Outputs per `DESIGN.md`/`docs/design`, with the
   1100 ms delay hint.
6. **`parseSinks`:** tag the `airpipe` sink (`airplay: true`) for grouping; otherwise
   unchanged. Docs: README/site requirements (Avahi, firewall), deploy notes.
7. **Verify on the Pi** (with the user's go-ahead): rebuild, pair, 10-minute offset and
   recreate-persistence check.
