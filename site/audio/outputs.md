# Speakers & DACs

In Docker, Soloist plays into Encore's own PipeWire graph, and Encore fans that audio out to
every output you switch on in **Settings → Audio Outputs**. You can play through the Pi's
headphone jack, HDMI and Snapcast all at once.

<img class="shot" src="/screenshots/settings-audio.png" alt="Audio Outputs with the Snapcast output and hardware sinks, each with a toggle">

## What shows up

Every ALSA sound card passed into the container through `/dev/snd` appears in the list:

- the board's **3.5 mm headphone jack**, if it has one
- **HDMI** audio
- **USB DACs** and USB speakers
- **DAC HATs**, once their overlay is enabled
  ([how](/guide/raspberry-pi#using-a-dac-hat))
- **Bluetooth speakers** the host has paired and connected (see [Bluetooth speakers](#bluetooth-speakers))
- **Snapcast**, Encore's built-in [multi-room stream](/audio/snapcast), on by default

If a card is missing, check `aplay -l` on the Pi lists it, and that the Compose file mounts
both `/dev/snd` and `/run/udev`. Use **Refresh sinks** to rescan after plugging something in.

Encore relinks outputs on its own within 30 seconds when a card is plugged in or PipeWire
restarts. An output you switched on that isn't connected stays in the list as
**(not detected)**, so you can switch it off.

Hardware outputs start at full volume, so Spotify's volume control is the only one you
need. Snapcast rooms also have their own per-client volume in Snapweb.

## Bluetooth speakers

Encore pairs Bluetooth speakers itself, using the host's BlueZ (A2DP playback only; no
headset or microphone profiles). A paired, connected speaker shows up as its own output.

1. Put the speaker in **Bluetooth pairing mode**, usually by holding its Bluetooth button
   until the light flashes. A speaker that isn't in pairing mode won't show up in a scan.
2. On **Audio Outputs**, under **Bluetooth**, choose **Scan for speakers**. In standalone
   mode the same section is under **Settings › Soloist**.
3. Choose **Pair speaker** next to it. If the speaker asks for a PIN or a passkey, Encore
   asks you for it there.
4. Switch the speaker on in **Audio Outputs**.

A selected speaker that switches off or drifts out of range reconnects on its own when it
comes back. **Disconnect** keeps it disconnected until you connect it again.

Host requirements:

- **BlueZ is running** (`bluetoothd`) with a powered adapter (`bluetoothctl show`).
- **Docker: the host's `/run/dbus` is mounted** into the container, as in the example
  Compose file. Without it the Bluetooth section says Bluetooth isn't available.
- **No Bluetooth-enabled audio server on the host.** PipeWire or PulseAudio with
  Bluetooth support would claim the speaker's A2DP endpoint instead of Encore.

### Troubleshooting

| What you see | What to do |
|---|---|
| Bluetooth isn't available | Check the requirements above: an adapter, `bluetoothd` running and, in Docker, the `/run/dbus` mount. |
| The speaker isn't found | Put it in pairing mode and scan again. If it's connected to a phone, disconnect it there first. |
| "Encore's Bluetooth audio isn't running" | Restart Encore. If it keeps happening, check `bluetoothctl show` lists **Audio Source**: if not, Encore's PipeWire couldn't register with BlueZ. |
| "The speaker didn't respond" | Switch the speaker on, bring it closer, and try again. |
| "Connected, but no audio sink appeared" | Turn off Bluetooth audio in the host's own PipeWire or PulseAudio, then reconnect. |

Disconnecting the speaker removes its output; one you switched on is kept in the list
as **(not detected)** and skipped until it reconnects.

## Playing from your phone (Bluetooth receiver)

Encore can also work the other way round: your phone plays through Encore's speakers over
Bluetooth, with no Spotify involved. The audio goes into the same place Spotify's does, so it
reaches every output you've switched on.

1. Switch the receiver on: the Bluetooth button on the touchscreen, or **Bluetooth receiver**
   on **Audio Outputs** (in standalone mode, under **Settings › Soloist**). It is off until you do.
2. On your phone, pair with the name shown there. It's your Spotify device name with `-bt` on the
   end, for example `pispot-bt`. Nothing asks for a passkey.
3. Play something. It pauses Spotify, and the track and artist appear on the touchscreen, with
   previous, play/pause and next controlling the phone. Only one source plays at a time: starting
   Spotify again pauses the phone.

While the receiver is on, anyone in range can pair with it, so switch it off when you're done.
Switching it off disconnects your phone and stops it reconnecting by itself. If the receiver
won't switch on and says Bluetooth is blocked, the host has Bluetooth turned off with rfkill;
unblock it on the host (`rfkill unblock bluetooth`).

The phone controls its own volume, and Bluetooth sends no album art.

One phone can't do both jobs. If the phone that is streaming over Bluetooth is also the one you
use to control Spotify, pressing play in its Spotify app pauses Spotify again, because Encore's
"pause the phone" request reaches the app you just started. Stop the phone's own playback first, or
control Spotify from another device.

## AirPlay 2 speakers and TVs

Encore can play to AirPlay 2 receivers, including many Roku TVs and players, using
[airpipe](https://github.com/kushuh/airpipe). Docker only. Only AirPlay 2 devices work;
older AirPlay 1 receivers and Rokus without AirPlay 2 don't show up.

1. On **Audio Outputs**, under **AirPlay 2**, find your speaker. The list refreshes on its own;
   choose **Scan again** if it's new.
2. If it says **Needs pairing**, choose **Pair**. The speaker or TV shows a PIN on its screen;
   type it in. You only do this once, and the pairing survives container recreation.
3. Switch the speaker on. Several speakers can be on at once and play in sync.
4. Switch on the **AirPlay** output in the list above it.

All AirPlay speakers share that one output, so they share one **Delay**. Each switched-on speaker also has its own **Delay (ms)** (-1000 to 1000) to line it up with the other AirPlay speakers; saving it briefly reconnects that speaker so it applies at once. AirPlay plays about
1.1 seconds late (the **Balanced** setting), so to line a hardware output up with it, give that
output a Delay of about 1100 ms and adjust by ear. Keep **Keep speakers connected between songs**
on, or the first second after every pause is cut off.

Requirements:

- **`avahi-daemon` runs on the host**, and the host's `/run/dbus` is mounted (as for Bluetooth).
- The host firewall allows **UDP 5353, 6111 and 6112** from your LAN.
- Not available on 32-bit ARM images.

Pairing keys and settings live in `config/airpipe/` next to `config.yaml`. Keep that folder
private: it holds the speakers' pairing keys.

## Per-output delay

Each hardware output has a **Delay (ms)** setting, from 0 to 5000 ms. Use it to line a
local speaker up with Snapcast clients in other rooms, or with a TV that adds its own
latency.

Saving a changed delay briefly interrupts every delayed output. That's expected for a
setting you calibrate once and leave.

## In config.yaml

Outputs are listed by their PipeWire `node.name`:

```yaml
audio:
  outputs:
    - alsa_output.platform-bcm2835_audio.stereo-fallback
  output_delays:
    alsa_output.platform-bcm2835_audio.stereo-fallback: 120
  snapcast: true
```

The exact names depend on your hardware. Pick them in the console rather than guessing.

::: info Standalone mode
Without Docker there's no fan-out. Pick a single PipeWire device for Soloist in
**Settings → Soloist** instead.
:::
