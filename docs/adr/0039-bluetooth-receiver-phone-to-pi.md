# Bluetooth receiver: a phone plays through Encore

Operators want to play music from a phone through the same speakers Soloist feeds, with no
Spotify involved. ADR-0033 scoped Bluetooth to A2DP *output* ("no Bluetooth source"); this adds
the other direction, a **Bluetooth receiver**: the adapter acts as an A2DP sink, a phone as the
source.

**A phone's stream is routed into `soloist-sink`.** Its PipeWire node (`bluez_input.<MAC>.*`)
is linked to `soloist-sink:playback_*` and nowhere else, so it takes exactly Spotify's path:
Snapcast, AirPlay, hardware sinks, per-output delay and trim (ADR-0011, ADR-0013). A WirePlumber
rule (`target.object = soloist-sink`) makes that the default; Encore also checks the links while a
phone is streaming and corrects them, because WirePlumber would otherwise add a second link to the
default sink and play the audio twice.

**It is off until switched on, and only then pairable.** The state is runtime-only (no Config
File field) and is off at every boot. Switching it on powers the adapter, names it `<Spotify device
name>-bt` so it can be told apart from the Spotify Connect target, makes it discoverable and
pairable with no timeout, and registers a `NoInputNoOutput` pairing agent that approves the
pairing and the audio and AVRCP services (and rejects everything else). Switching it off reverses
all of it: not discoverable, not pairable, agent gone, the name reset, every phone disconnected
and un-trusted. BlueZ skips the agent for trusted devices, so un-trusting is what keeps a paired
phone from reconnecting by itself while the receiver is off. The agent is separate from the pairing
agent of ADR-0033, which only exists during a speaker pairing and prompts a Web Session.

**The last source to start wins.** When a phone's transport goes `active`, the Proxy sends
Soloist `pause` once (the Hub's injected-frame path, ADR-0006). The reverse also holds: when
Spotify goes from not playing to playing while a phone is playing, the receiver pauses the phone
over AVRCP, so only one stream is ever audible. Only a change from a known non-playing status
counts (a status replayed on connect never pauses a phone), and Spotify frames are ignored for 5 s
after our own takeover pause so a stale one cannot pause the phone that just took over.

**Now playing comes from the phone's AVRCP player.** BlueZ exposes `org.bluez.MediaPlayer1`
(status, title, artist, album, duration, position). The Proxy polls BlueZ once a second while the
receiver is on and publishes one proxy-originated frame, `bluetooth_receiver`
(`BluetoothReceiverFrame`), through `Hub.setProxyFrame`, which also replays it to every new client.
That frame carries the on/off state too, so the touchscreen and the web UI follow it live without
their own polling. It is re-sent only when something changes or the position leaves the line it
was expected to follow. Phones normally send no artwork over AVRCP, so the screen shows a
Bluetooth placeholder. Transport buttons go to the phone's player through
`POST /api/bluetooth/receiver/control` (and `/api/screen/receiver/control` for the touchscreen).

The touchscreen shows the phone's track while it plays, and while it is paused if it was the last
source to play. Spotify-only controls (seek, shuffle, repeat, volume) are disabled for a phone: the
phone owns its own volume. A Bluetooth button in the screen's header toggles the receiver and works
whether or not Spotify is playing. The Audio page (Docker) and Settings (standalone) get a
"Bluetooth receiver" card with the same toggle and a list of known phones.

## Consequences

- Amends ADR-0033's "A2DP output only" scope and ADR-0003's WirePlumber role list: the container's
  PipeWire now offers `a2dp_sink` as well as `a2dp_source`.
- While the receiver is on, anyone in range can pair: Just Works with no passkey. The UI says so;
  the receiver is meant to be switched on for the pairing and off after.
- The adapter's own name is changed while on and restored on off. Host settings the operator made
  by hand (a custom alias, being discoverable) are overwritten when the receiver is switched on or off.
- If the adapter is blocked (rfkill), switching on fails with that reason; Encore cannot unblock it
  from inside the container.
- Standalone mode needs no routing: the host's PipeWire sends the phone's stream to its default
  sink, which is where Soloist plays.
- Known limit: one phone cannot be both the Bluetooth source and the Spotify Connect controller.
  AVRCP `Pause` goes to whichever media session is active on the phone, not to a chosen app. When
  you press play in the phone's Spotify app, that app becomes the active session, so our pause
  for "Spotify started" lands on Spotify itself, which pauses its own Connect playback (and again
  on every press of play). The receiver cannot tell the apps apart, so this is documented, not
  worked around: stop the phone's own playback first, or control Spotify from a second device.
- Not done: mapping the phone's volume; artwork; the existing web UI MiniPlayer (it still shows
  Spotify only).
