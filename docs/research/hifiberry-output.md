# HiFiBerry DAC output for Encore: research

Status: research only, nothing changed in the repo or on the Pi. Written 2026-12-09.
Items marked **(unverified)** need the board in hand or come from memory/vendor pages that
could not be opened directly.

## Update: board already owned

The user already owns a **HiFiBerry DAC+ (HW 2.6)** from a previous project, so no purchase is
needed. Its silkscreen reads `dtoverlay=hifiberry-dacplus`, the legacy overlay used before
the Standard/Pro split. That file exists on the Pi (`/boot/firmware/overlays/hifiberry-dacplus.dtbo`)
and still works on kernel 6.18.

```ini
dtoverlay=hifiberry-dacplus
dtparam=audio=off
```

- Check `ls /proc/device-tree/hat/` first: a pre-programmed HAT EEPROM may already load the
  overlay, and a duplicate `dtoverlay=` line risks loading the codec twice.
- Fallbacks if the card is missing or silent: the legacy overlay probes for on-board
  oscillators to tell Standard from Pro, so try `hifiberry-dacplus-std` (no oscillators) or
  `hifiberry-dacplus-pro` (oscillators near the RCA jacks).
- The board ranking below is kept for reference only; this board is DAC+ Standard/Pro-class
  (PCM5122, I2S, RCA out). All other findings (no Encore code or compose changes, power
  and touchscreen stacking caveats, host PipeWire contention, soak test) apply unchanged.

## TL;DR

- The Pi is a **Raspberry Pi 3 Model B Rev 1.2**, Raspberry Pi OS (Debian 13 trixie), kernel
  `6.18.65+rpt-rpi-v8`. Onboard jack is the PWM `bcm2835 Headphones` card (noisy by design).
- Encore needs **no code change to work** with a HiFiBerry: it is just another ALSA card, and
  the existing `/dev/snd` + `/run/udev` compose mounts already cover it. The work is host
  config (`dtoverlay=`), docs, and a few small polish items.
- **Recommendation (superseded: the user already owns a DAC+ HW 2.6, use `dtoverlay=hifiberry-dacplus`): HiFiBerry DAC+ Standard** (`dtoverlay=hifiberry-dacplus-std`) for value;
  **DAC2 Pro** (`hifiberry-dacplus-pro`) if you also want a headphone out and the lowest
  noise. Details and ranking below.
- Biggest practical risk is not audio: the Pi already reports **past under-voltage and
  throttling** (`get_throttled=0x50000`). Adding a HAT and a 7" display on a Pi 3B needs a
  proper 5V supply and the display should not be powered through the Pi's header.
- Existing doc `site/guide/raspberry-pi.md` tells HiFiBerry users to use
  `dtoverlay=hifiberry-dacplus`. On kernels >= 6.1.77 HiFiBerry says Standard and Pro use new
  overlay names, so that example is out of date for this Pi (see section 5).

## 1. Current Pi state (read-only SSH checks)

| Item | Value |
| --- | --- |
| Model (`/proc/device-tree/model`) | Raspberry Pi 3 Model B Rev 1.2 |
| OS / kernel | Debian GNU/Linux 13 (trixie), `6.18.65+rpt-rpi-v8` aarch64 |
| RAM | ~904 MB total, ~440 MB available |
| `aplay -l` | card 0 `vc4hdmi` (HDMI), card 1 `Headphones` (`bcm2835 Headphones`, 8 subdevices) |
| `/boot/firmware/config.txt` (audio-relevant) | `dtparam=audio=on`; `#dtparam=i2c_arm=on`, `#dtparam=i2s=on`, `#dtparam=spi=on` all commented; `dtoverlay=vc4-kms-v3d`; `display_auto_detect=1`; `arm_64bit=1` |
| HiFiBerry overlays present in `/boot/firmware/overlays` | yes: `hifiberry-dac`, `-dacplus`, `-dacplus-std`, `-dacplus-pro`, `-dacplushd`, `-dacplusdsp`, amp variants etc. |
| Kernel modules | `snd_bcm2835`, `snd_soc_core`, `snd_soc_hdmi_codec` loaded; no I2S DAC codec yet |
| Host audio servers | Host runs a **user-session** `pipewire`, `pipewire -c filter-chain.conf`, `wireplumber`, `pipewire-pulse` as `cgraham` (Pi OS desktop defaults; systemd *system* units report inactive). Host WirePlumber sees the onboard card (`alsa_output.platform-3f00b840.mailbox.stereo-fallback`) |
| Container | `encore-encore-1`, `network_mode: host`, `/dev/snd` device, binds `/run/udev:ro` and `/run/dbus:ro`; runs its own root PipeWire + WirePlumber + Snapserver under s6 |
| Container graph | Sinks: `soloist-sink` (null), `alsa_output.platform-3f00b840.mailbox.stereo-fallback` (desc "Built-in Audio Stereo"), `airpipe` (AirPlay), `spotify`; delay filter chain for the onboard sink is active |
| Graph clock | `clock.rate 48000`, `clock.allowed-rates [48000]`, `clock.quantum 1024` (about 21 ms), min 32, max 2048 |
| `vcgencmd get_throttled` | `0x50000` = under-voltage **has occurred** (bit 16) and throttling **has occurred** (bit 18) since boot (not currently active) |
| Temp | ~71 C |

Observations that matter:

1. `deploy.md` says the test target is "a Raspberry Pi 4 (Armbian trixie)"; it is actually a
   Pi 3B on Raspberry Pi OS. Worth correcting when docs are next touched.
2. ALSA card numbers are not stable (HDMI is card 0, headphones card 1 today; a DAC will
   shuffle them). Encore selects by PipeWire `node.name`, which is derived from the platform
   path, not the card number, so this is fine.
3. Two PipeWire instances (host user session and container) both enumerate ALSA cards.
   Today that works because the bcm2835 card has 8 subdevices (software mixing in
   hardware driver). **An I2S DAC exposes a single playback subdevice**, so only one
   process can have the PCM open at a time. See risks.

## 2. Board options (Pi 3B, analog goal)

All HiFiBerry DAC HATs use the Pi's I2S pins, so they work on a 3B (40-pin header). Prices
are rough and from retailer pages seen via search (Pi Hut, PiShop, Core Electronics); check
current stock. SNR figures are vendor "typical".

| Board | Fits 3B | Output | Chip / features | Overlay (kernel >= 6.1.77) | Rough price | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **DAC+ Standard** | Yes, full-size HAT | RCA line out | PCM5122-class DAC, HAT EEPROM auto-detect, hardware volume | `hifiberry-dacplus-std` | ~GBP 33.50 ex VAT | Best value. Overlay was `hifiberry-dacplus` before 6.1.77. |
| **DAC2 Pro** (successor to discontinued DAC+ Pro) | Yes | RCA line out, plus headphone output (connector type unverified) | SNR 112 dB, THD+N -93 dB, 2.1 Vrms out; hardware volume, EEPROM, headphone amp | `hifiberry-dacplus-pro` **(unverified for DAC2 Pro specifically; DAC+ Pro uses it)** | ~USD 90-95 retail (the MagPi review's GBP 35 figure looks outdated) | Quieter, more drive. Overkill for powered speakers, nice with headphones. |
| **DAC2 HD** | Yes | RCA line out (gold RCA), headphone out | SNR 123 dB typical, THD+N -108 dB, 192 kHz/24-bit | `hifiberry-dacplushd` | ~GBP 108 / USD 110 | Needs kernel >= 4.19.97 (fine). Best measured, priciest. |
| **DAC+ Light** | Yes | RCA | PCM5101A-class, no hardware volume, no EEPROM per vendor-family patterns **(unverified)** | `hifiberry-dac` | cheapest of the HATs | Fixed-level. Fine if Spotify does the volume (Encore already does). |
| **DAC+ Zero** | Half-size pHAT; physically fits the 3B's header, covers the 40 pins only partly | Solder pads / pins, no RCA jack **(unverified exact connector)** | PCM5102-class, no EEPROM, no volume | `hifiberry-dac` | ~GBP 21.50 ex VAT | Made for the Zero. Poor match for "plug in a lead", needs soldering. |
| DAC+ DSP | Yes | RCA | DSP, no hardware volume | `hifiberry-dac` | higher | Not needed. |
| Amp2 / Amp4 / Amp+ | Yes | **Speaker terminals** (needs 12-24 V) | Class-D amp | `hifiberry-dacplus` / amp overlays | n/a | Wrong tool for a line-level analog goal. Skip. |

Overlay list is HiFiBerry's own "configuring Linux 4.x or higher" page: Light, Zero and DSP
use `hifiberry-dac`; Standard uses `-dacplus` before 6.1.77 and `-dacplus-std` after; Pro
uses `-dacplus` before and `-dacplus-pro` after; DAC2 HD uses `-dacplushd`. All of those
overlay files exist on this Pi.

Quality reality check: every board here is a large step up from the Pi 3's PWM jack
(which has a high noise floor and ~10-bit-equivalent resolution). Differences between
Standard, DAC2 Pro and HD are audible mainly on high-sensitivity headphones/IEMs or very
quiet rooms. For powered speakers/an amp via RCA the Standard is already clean.

### Ranking (for: Pi 3B, clean analog, plan to add 7" touchscreen)

1. **DAC+ Standard** - best value, RCA, hardware volume (unused by Encore), auto-detect.
2. **DAC2 Pro** - choose this if you want a 3.5mm/headphone-class output and the lowest
   noise; roughly 2.5-3x the price.
3. **DAC+ Light** - cheapest clean option; fixed output, otherwise equivalent in the Encore
   flow.
4. **DAC2 HD** - best specs, worst value for a Pi 3B + Spotify (source is 44.1 kHz lossy
   Ogg; the graph is 48 kHz).
5. **DAC+ Zero** - wrong form factor and needs soldering.
6. Amp variants - excluded (speaker-level).

If the goal is literally a "3.5 mm jack" lead: all of these are RCA; use a stereo RCA to
3.5 mm cable (~GBP 3), or pick the DAC2 Pro and confirm its headphone connector.

### Physical, GPIO, I2C, 5V conflicts with the 7" touchscreen

- DAC HATs use I2S on **GPIO 18-21 (pins 12, 35, 38, 40)** and HiFiBerry states these
  cannot be used for anything else. Pins 27/28 (HAT ID EEPROM) are reserved. Pro-class
  boards also talk to the codec over **I2C (GPIO 2/3, pins 3/5)**.
- Official 7" Touch Display (v1) and Touch Display 2 carry video **and touch data over
  the DSI ribbon**, and take power from the header: per Raspberry Pi docs connect the
  3-pin cable to **pins 2, 4, 6** (red 5 V to pin 2, black GND to pin 6). The display
  **does not use pins 12/35/38/40 or 2/3 for signalling**, so there is no signal conflict.
  Confirm with the touchscreen research session; I did not find pin-level I2C routing
  of the DSI connector.
- The real conflicts are **mechanical and electrical**:
  1. A seated HAT covers all 40 pins, so the display's 3-pin power cable has nothing to
     clip onto. Options: a **stacking/extra-tall header** (HiFiBerry sells stacking
     headers but says it cannot guarantee stacking with other add-ons and gives no refund)
     so the jumper clips to the pins below the HAT; or **power the display separately**
     (Raspberry Pi docs allow a separate USB supply, but you must **not** connect the
     header power cable if you do; do not mix).
  2. **Power budget.** Pi 3B (2.5 A supply recommended) feeding the display (~0.5-0.8 A)
     plus a HAT through the micro-USB input, on a board that already logged an
     under-voltage event. Recommend a good 5 V / 3 A+ supply, short thick cable, and
     powering the display from its own supply or a Y-power arrangement.
  3. **Case/mounting.** Display-back mounting plates put the Pi on the back; the HAT adds
     ~12 mm and its RCA jacks stick out on the HAT edge. Check clearance in the intended
     enclosure, and that the DSI ribbon (15-way, since the 3B is pre-Pi 5) is not pinched.
  4. Raspberry Pi 3B DSI port is at the board edge, not under the HAT, so the ribbon
     route is not blocked by the HAT.
- Software: the existing `display_auto_detect=1` and `vc4-kms-v3d` in `config.txt` are
  compatible; nothing in the DAC overlay needs `dtparam=i2c_arm=on` (the overlay brings
  up the I2C it needs).

## 3. Host setup, end to end

1. Power off, seat the HAT (with spacers; tighten standoffs), reconnect, boot.
2. Edit `/boot/firmware/config.txt` (host, needs sudo). Under `[all]`:

   ```ini
   # Pick ONE for your board:
   dtoverlay=hifiberry-dacplus-std     # DAC+ Standard
   #dtoverlay=hifiberry-dacplus-pro    # DAC2 Pro / DAC+ Pro
   #dtoverlay=hifiberry-dacplushd      # DAC2 HD
   #dtoverlay=hifiberry-dac            # DAC+ Light / Zero / DSP
   # Onboard PWM jack off so the DAC is the only analog card:
   dtparam=audio=off
   ```

   Changing `dtparam=audio=on` to `off` removes the `bcm2835 Headphones` card; **HDMI
   audio (`vc4hdmi`) remains** because it comes from `vc4-kms-v3d`. Keeping onboard on is
   also fine; both appear as separate outputs, which gives an easy A/B.
3. Reboot. Verify on the host: `aplay -l` (expect a card like
   `sndrpihifiberry [snd_rpi_hifiberry_dacplus]` for the DAC+ family, `vc4hdmi` unchanged),
   `dmesg | grep -iE "pcm512|hifiberry|snd"`, `amixer -c sndrpihifiberry scontrols`
   (Pro-class boards expose `Digital`, which Encore leaves at 0 dB). If the card is
   missing, add `dtdebug=1` and re-read dmesg (HiFiBerry's own advice).
4. Restart the container (`docker compose up -d --force-recreate` or restart) so its
   PipeWire/WirePlumber re-enumerates with the new card's udev data. Because the card
   exists at host boot, `/run/udev` already contains its entry; no rebind is needed.
5. In the container's PipeWire the card appears as an `Audio/Sink`. Expected (from a
   forum dump of a PCM512x HiFiBerry on a Pi, **unverified on this exact kernel/overlay**):
   - `node.name`: `alsa_output.platform-soc_sound.stereo-fallback`
   - `alsa.card_name`: `snd_rpi_hifiberry_dacplus` (DAC+ family; other overlays use
     their own `snd_rpi_*` names)
   - `device.profile.name`: `stereo-fallback`; format seen `s32le 2ch 48000Hz`; flags
     `HARDWARE DECIBEL_VOLUME`
   The name and the exact card name must be read off the Pi after the board is
   installed: `docker exec encore-encore-1 pw-dump | grep -E "node.name|alsa.card_name"`.
6. What the Audio page would show today: `parseSinks()` (src/pipewire.ts:55) picks
   `alsa.card_name ?? node.nick ?? node.description ?? name`, so the row title would be the
   raw string **"snd_rpi_hifiberry_dacplus"** with kind "Hardware sink". Functional but ugly.

## 4. What Encore needs

Walk through the existing mechanics:

| Area | Verdict |
| --- | --- |
| Hardware-sink fan-out (`reconcileOutputs`, `soloist-sink:monitor_FL/FR` -> `playback_FL/FR`) | Works unchanged. Stereo-fallback sinks have FL/FR playback ports, same as the bcm2835 sink. |
| Selection by `node.name` / config `audio.outputs` | Works. Name is path-derived, so stable across the ALSA index shuffle. Note it **changes** vs the onboard node, so a config that lists the onboard node must be switched to the DAC node in the UI. |
| Per-output Delay (ADR-0013) | Works unchanged (filter-chain between monitor and sink). A DAC output is lower latency than Bluetooth, so default 0. Users mixing DAC + Bluetooth use Delay on the DAC as already documented. |
| Standalone device picker (ADR-0019, `listStandaloneSinks`) | Works unchanged; same `parseSinks`. |
| `outputsNeedRelink` / 30 s poll | Works; handles a DAC appearing after boot. |
| Sample rate / format | Graph is pinned to **48 kHz** (`clock.allowed-rates [48000]`). PCM51xx/PCM5122 and DAC2 HD all run 48 kHz natively; `s32le` or `s24` is negotiated by the ALSA sink. No change. Higher-res isn't useful: the Spotify source tops out at 44.1/48 kHz. |
| Volume | WirePlumber default sink volume is 0.4^3; `81-full-sink-volume.conf` sets `device.routes.default-sink-volume = 1.0` so new sinks start at full. With a hardware-volume DAC (Pro-class `Digital` control, flag `HARDWARE DECIBEL_VOLUME`) PipeWire maps that to the codec's mixer at 0 dB, which is the correct "bit-perfect-ish, Spotify controls level" behavior. WirePlumber state is not persisted in the container, so if a user moves the hardware level manually it resets on recreate. Fine. Light/Zero have no mixer, so volume is software at 1.0: also fine. |
| Clock drift vs null-sink graph | `soloist-sink` is a null sink, so the graph is driven by a software timer, not the DAC. The ALSA sink then rate-adapts (DLL/resample) like the existing bcm2835 and Bluetooth sinks do. The Standard/Light/Zero derive their master clock from the Pi's I2S clock, which is not locked to the system timer; expect the same adaptive resampling as today, no new failure mode, but a multi-hour soak should be done (watch `pw-top` ERR/xruns). |
| ALSA buffer / latency | Quantum 1024 at 48 kHz (21 ms). The I2S ALSA driver default period/buffer usually fit; PipeWire's `api.alsa.headroom`/period sizes may need a nudge only if xruns show on the 3B under load (Soloist + Snapserver + Node). Not expected to be required. |
| Suspend / pop on idle | WirePlumber suspends idle sinks after ~5 s (`session.suspend-timeout-seconds`). Some PCM51xx boards click on resume. If so, add a WirePlumber rule (a new `docker/wireplumber/83-*.conf`) with `session.suspend-timeout-seconds = 0` for `node.name = "~alsa_output.platform-soc_sound.*"` **(unverified; only add if the click is reproducible)**. |
| Compose changes for Docker users | **None.** `devices: /dev/snd`, `/run/udev:ro` and s6 root already cover it (comment in `docker-compose.yml` already says "e.g. a HAT DAC"). |
| Host PipeWire contention | New risk, see section 6. |

Things worth changing in the repo (all optional polish):

1. **Friendlier description**: add a small normalizer in `parseSinks()` so a `snd_rpi_hifiberry_*` card name shows as e.g. "HiFiBerry DAC+". Cheap: strip `snd_rpi_`, replace `_` with spaces, title-case HiFiBerry; keep fallbacks. (The comment at line 62 shows the author already expects names like "IQaudIODAC".)
2. **Icon / kind label** in `src/web-vue/pages/Audio.vue:76-82,178-181`: today all non-Bluetooth hardware uses `PhSpeakerHifi` and the kind "Hardware sink". Could distinguish DAC (the HiFi icon is already apt) from HDMI/headphones using `device.bus` / card name; not necessary. A cheap, honest improvement is the kind text, e.g. "Hardware sink - DAC HAT".
3. **Docs correction** (section 5).
4. Optional: `docs/agents/deploy.md` hardware description (Pi 3B / Raspberry Pi OS, not Pi 4 / Armbian).

## 5. Documentation to add

- `site/guide/raspberry-pi.md` ("Using a DAC HAT", lines ~117-133): replace the single
  `hifiberry-dacplus` example with a per-board overlay table (above), state that Standard
  and Pro changed names at kernel 6.1.77, keep the `dtparam=audio=off` note and explain
  HDMI audio stays; add "check `aplay -l`, then restart Encore", an under-voltage/power
  warning, and a short "touchscreen + DAC HAT" power note.
- `site/audio/outputs.md`: under "What shows up" explain the DAC's row name, that hardware
  volume is left at 0 dB and Spotify's volume does the work, and that onboard + DAC can both
  be on (A/B) or the onboard turned off. Add troubleshooting rows: card missing -> overlay
  name/`dtdebug=1`; card present on host but not in Encore -> `/run/udev` mount + recreate;
  "device busy" / silent -> host PipeWire holding the card (single-subdevice I2S).
- A short "Choosing a board" paragraph linking HiFiBerry's overlay page.

## 6. Tests worth adding

`src/selftest.ts` already tests `parseSinks` (lines ~2125-2135, 4108-4112).

- Fixture: add a pw-dump sink for the DAC (`node.name alsa_output.platform-soc_sound.stereo-fallback`,
  `alsa.card_name snd_rpi_hifiberry_dacplus`, `media.class Audio/Sink`) and assert it is returned,
  and that the friendlier description normalizer (if added) maps it; assert unknown names fall
  through unchanged.
- Test that `desiredTargets`/`reconcileOutputs` link `soloist-sink:monitor_*` to
  `<dac node>:playback_*` (reuse the existing fake runner), including with a delay entry.
- Hardware soak (manual, on the Pi): 2-4 h playback with the DAC alone, then DAC + Bluetooth +
  Snapcast together; watch `pw-top` for xruns, `dmesg` for I2S underruns, `vcgencmd get_throttled`
  during playback with the display on. A/B jack vs DAC for noise floor (volume at 0, no
  playback: hiss/whine).

## 7. Risks and what could not be verified

Not verifiable without the board:

- Exact `node.name`, `alsa.card_name` and description produced by kernel 6.18 with each overlay
  (forum evidence is for older kernels / a car-HAT).
- Whether DAC2 Pro really takes `hifiberry-dacplus-pro`; DAC+ Light/Zero hardware details
  (EEPROM, output connector); current prices and stock; DAC2 Pro headphone connector type.
- Pop on sink suspend, I2S clock behavior under a long soak, xruns on a 3B under load.

Known risks:

- **Power.** Under-voltage already recorded; a HAT + 7" display from one supply makes it
  worse and can corrupt SD/audio. Fix the supply first.
- **Host PipeWire grabbing the single-subdevice DAC.** The host user session runs
  PipeWire/WirePlumber, which can open the card for probing or hold it. If the card shows up
  on the host but is busy/silent in the container, stop it with
  `systemctl --user mask --now pipewire pipewire-pulse wireplumber` for `cgraham` (and keep
  `filter-chain` off). It works for the 8-subdevice bcm2835 today only by luck of that driver.
- **Overlay naming** changes across kernels: pin the doc to "kernel >= 6.1.77" and tell users
  of older kernels to use `hifiberry-dacplus`.
- **Stacking with the touchscreen**: HiFiBerry will not guarantee stacking headers with
  other add-ons; GPIO pin conflict is absent in theory, but the 3-pin power jumper issue is real.
- **Pi 3B memory**: ~440 MB available; the DAC adds no meaningful load.

## 8. Implementation and testing plan

1. Order the HAT (DAC+ Standard recommended) and a 5 V/3 A supply; decide touchscreen power.
2. Install on the Pi, add the overlay, `dtparam=audio=off` (or keep it for the A/B), reboot,
   confirm `aplay -l` and `dmesg`.
3. Capture real `pw-dump` fields from the container; update the fixture/expected strings
   from this research with the observed values.
4. In the Encore UI: refresh sinks, switch on the DAC row, turn off onboard, play Spotify;
   check Delay slider with and without Bluetooth, and Snapcast alongside.
5. Soak 2-4 h; check `pw-top`, `dmesg`, `get_throttled`, temp.
6. Land the small code polish (description normalizer + tests), doc updates in
   `site/guide/raspberry-pi.md` and `site/audio/outputs.md`, and the `deploy.md` hardware correction.
7. If clicks on idle: add the WirePlumber `session.suspend-timeout-seconds = 0` rule.

## Sources

- HiFiBerry overlays per board: https://www.hifiberry.com/?p=18658 ("Configuring Linux 4.x or higher")
- HiFiBerry GPIO usage: https://hifiberry.com/?p=64904
- DAC2 Pro datasheet: https://www.hifiberry.com/docs/data-sheets/datasheet-dac2-pro/
- DAC2 HD datasheet: https://www.hifiberry.com/docs/data-sheets/datasheet-dac-hd/
- DAC+ Pro (archived): https://www.hifiberry.com/docs/archive/datasheet-dac-pro/
- MagPi review of DAC2 Pro/HD: https://magazine.raspberrypi.com/articles/hifiberry-dac2-pro-and-hd-review
- Pi Hut listings (Standard, Zero, DAC2 HD): https://thepihut.com/collections/hifiberry
- Raspberry Pi Touch Display 2 docs: https://www.raspberrypi.com/documentation/accessories/touch-display-2.html
- Raspberry Pi Touch Display docs: https://www.raspberrypi.com/documentation/accessories/display.html
- Forum dump of a HiFiBerry DAC+ PipeWire sink: https://hudiy.eu/community/viewtopic.php?p=803
- Repo: `src/pipewire.ts`, `src/web-vue/pages/Audio.vue`, `docker/wireplumber/81-full-sink-volume.conf`,
  `docker-compose.yml`, `site/guide/raspberry-pi.md`, `site/audio/outputs.md`, ADR-0011/0013/0015/0019.
