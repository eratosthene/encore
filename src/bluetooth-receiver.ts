// The Bluetooth receiver (ADR-0038): the host's adapter accepts audio from a phone. The phone's
// stream is routed into soloist-sink like Soloist's own audio, and its AVRCP player (title,
// artist, play state) is published as a proxy-originated "bluetooth_receiver" frame.
//
// Everything is runtime state, off at boot: while the receiver is on, the adapter is
// discoverable and pairable and a permissive pairing agent is registered; turning it off
// undoes all of that and drops every phone, so a phone can never reconnect on its own.

import { Variant, defineInterface, type MessageBus } from "dbus-native";
import {
  BluetoothError,
  displayName,
  lowestIndexAdapter,
  systemBus,
  uuidsOf,
  type BusConnect,
  type Managed,
  type Props,
} from "./bluetooth.js";
import { routeBluetoothInputs } from "./pipewire.js";
import { isDockerMode } from "./runtime.js";
import { makeLog } from "./log.js";
import {
  BLUETOOTH_RECEIVER_FRAME,
  type BluetoothReceiverFrame,
  type ReceiverAction,
  type ReceiverPhone,
  type ReceiverTrack,
} from "./wire-contract.js";

const log = makeLog("bluetooth-receiver");

// A phone sends audio, so it advertises the A2DP *source* service.
const A2DP_SOURCE_UUID = "0000110a-0000-1000-8000-00805f9b34fb";
// Services a phone may use on us. BlueZ names the profile being connected, which for a phone
// sending audio to us can be either end of A2DP: the source (the phone) or the sink (us), plus the
// generic audio-distribution UUID, and AVRCP target/controller for the remote's buttons.
const ALLOWED_SERVICES = new Set([
  "0000110a-0000-1000-8000-00805f9b34fb",
  "0000110b-0000-1000-8000-00805f9b34fb",
  "0000110c-0000-1000-8000-00805f9b34fb",
  "0000110d-0000-1000-8000-00805f9b34fb",
  "0000110e-0000-1000-8000-00805f9b34fb",
]);

export const RECEIVER_AGENT_PATH = "/org/encore/bluetooth/receiver_agent";
export const POLL_MS = 1000;
const ROUTE_EVERY_MS = 3000;
// After we pause Spotify for a phone, ignore Spotify "playing" frames for this long: a stale one
// still in flight must not pause the phone that just took over.
const TAKEOVER_GRACE_MS = 5000;
const BLUEZ_TIMEOUT_MS = 3000;
// Re-publish when the phone's reported position strays this far from where we expected it.
const POSITION_DRIFT_MS = 1500;

// ---------- parsing ----------

export interface PlayerState {
  path: string;
  status: string; // playing | paused | stopped | ... (BlueZ's AVRCP status)
  track: ReceiverTrack | null;
  positionMs: number | null;
}

export interface PhoneState extends ReceiverPhone {
  path: string;
  trusted: boolean;
  player: PlayerState | null;
}

export interface ReceiverSnapshot {
  adapter: string | null;
  powered: boolean;
  phones: PhoneState[];
}

function str(p: Props, key: string): string {
  const v = p[key];
  return typeof v === "string" ? v : "";
}

function ms(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function parsePlayer(path: string, p: Props): PlayerState {
  // Track is an a{sv}; dbus-native hands it back as a plain object of plain values.
  const raw = (p.Track ?? {}) as Record<string, unknown>;
  const title = String(raw.Title ?? "");
  const artist = String(raw.Artist ?? "");
  const album = String(raw.Album ?? "");
  const durationMs = ms(raw.Duration) ?? 0;
  const track = title || artist || album ? { title, artist, album, durationMs } : null;
  return { path, status: str(p, "Status"), track, positionMs: ms(p.Position) };
}

export function parseReceiver(objects: Managed): ReceiverSnapshot {
  const adapter = lowestIndexAdapter(objects);
  if (!adapter) return { adapter: null, powered: false, phones: [] };
  const powered = objects[adapter]["org.bluez.Adapter1"]?.Powered === true;
  const phones: PhoneState[] = [];
  for (const [path, ifaces] of Object.entries(objects)) {
    const d = ifaces["org.bluez.Device1"];
    if (!d || !path.startsWith(`${adapter}/`)) continue;
    if (d.Paired !== true || !uuidsOf(d).includes(A2DP_SOURCE_UUID)) continue;
    let streaming = false;
    let player: PlayerState | null = null;
    for (const [sub, subIfaces] of Object.entries(objects)) {
      if (!sub.startsWith(`${path}/`)) continue;
      if (subIfaces["org.bluez.MediaTransport1"]?.State === "active") streaming = true;
      const mp = subIfaces["org.bluez.MediaPlayer1"];
      if (mp && !player) player = parsePlayer(sub, mp);
    }
    const address = String(d.Address ?? "");
    phones.push({
      path,
      address,
      name: displayName(d) || address,
      connected: d.Connected === true,
      streaming,
      trusted: d.Trusted === true,
      player,
    });
  }
  phones.sort((a, b) => a.name.localeCompare(b.name));
  return { adapter, powered, phones };
}

// The phone to show and control: one that is sending audio, else any connected phone with a player.
export function activePhone(phones: PhoneState[]): PhoneState | null {
  return phones.find((p) => p.streaming) ?? phones.find((p) => p.connected && p.player) ?? null;
}

export interface FrameInput {
  available: boolean;
  enabled: boolean;
  name: string;
  error: string | null;
  snapshot: ReceiverSnapshot;
  now: number;
}

export function buildFrame({ available, enabled, name, error, snapshot, now }: FrameInput): BluetoothReceiverFrame {
  const active = activePhone(snapshot.phones);
  const player = active?.player ?? null;
  const streaming = snapshot.phones.some((p) => p.streaming);
  // A phone with no player (no AVRCP) that is sending audio is, as far as we can tell, playing.
  const playing = player ? player.status === "playing" : streaming;
  return {
    type: BLUETOOTH_RECEIVER_FRAME,
    available,
    enabled,
    name,
    error,
    phones: snapshot.phones.map(({ address, name: n, connected, streaming: s }) => ({ address, name: n, connected, streaming: s })),
    streaming,
    device: active ? active.name : null,
    playing,
    track: player?.track ?? null,
    positionMs: player?.positionMs ?? null,
    timestampMs: now,
    canControl: player !== null,
  };
}

// Whether a new frame is worth sending: anything but the clock moved, or the position left the
// line it was expected to follow (a seek, or a phone that paused without telling us).
export function frameChanged(prev: BluetoothReceiverFrame | null, next: BluetoothReceiverFrame): boolean {
  if (!prev) return true;
  const strip = (f: BluetoothReceiverFrame) => JSON.stringify({ ...f, positionMs: null, timestampMs: 0 });
  if (strip(prev) !== strip(next)) return true;
  if (prev.positionMs === null || next.positionMs === null) return prev.positionMs !== next.positionMs;
  const expected = prev.positionMs + (prev.playing ? next.timestampMs - prev.timestampMs : 0);
  return Math.abs(next.positionMs - expected) > POSITION_DRIFT_MS;
}

// What the pairing agent may approve: only the services a phone needs.
export function serviceAllowed(uuid: string): boolean {
  return ALLOWED_SERVICES.has(uuid.toLowerCase());
}

// ---------- the permissive agent ----------

// Registered only while the receiver is on. NoInputNoOutput makes the phone use Just Works
// pairing, so nobody has to compare a passkey: being on is the user's consent to pair.
function receiverAgentInterface() {
  const noReply = () => null;
  return defineInterface({
    name: "org.bluez.Agent1",
    methods: {
      Release: { handler: noReply },
      Cancel: { handler: noReply },
      RequestPinCode: { in: { device: "o" }, out: { pin: "s" }, handler: () => "0000" },
      RequestPasskey: { in: { device: "o" }, out: { passkey: "u" }, handler: () => 0 },
      RequestConfirmation: { in: { device: "o", passkey: "u" }, handler: noReply },
      DisplayPinCode: { in: { device: "o", pincode: "s" }, handler: noReply },
      DisplayPasskey: { in: { device: "o", passkey: "u", entered: "q" }, handler: noReply },
      RequestAuthorization: { in: { device: "o" }, handler: noReply },
      AuthorizeService: {
        in: { device: "o", uuid: "s" },
        handler: ({ device, uuid }) => {
          if (!serviceAllowed(uuid)) {
            log.warn("refusing service %s for %s", uuid, device);
            // dbus-native replies to a failed handler with the thrown error's `dbusName`.
            throw Object.assign(new Error("Service not allowed"), { dbusName: "org.bluez.Error.Rejected" });
          }
          return null;
        },
      },
    },
  });
}

// ---------- the controller ----------

export interface ReceiverHub {
  setProxyFrame(frame: { type: string } & Record<string, unknown>): void;
  inject(message: Record<string, unknown>): void;
  // Sees every upstream (Spotify) frame; lets the receiver notice Spotify starting to play.
  observe?(fn: (frame: { type: string; message: Record<string, unknown> }) => void): void;
}

export interface Receiver {
  frame(): BluetoothReceiverFrame;
  setEnabled(on: boolean): Promise<BluetoothReceiverFrame>;
  control(action: ReceiverAction): Promise<void>;
  tick(): Promise<void>;
  // Re-read BlueZ and publish, for changes made while the receiver is off (it only polls when on).
  sync(): Promise<void>;
  stop(): void;
}

export interface ReceiverOptions {
  connect?: BusConnect;
  deviceName?: () => string;           // the Spotify device name; the adapter is named "<it>-bt"
  now?: () => number;
  route?: () => Promise<unknown>;      // route phone streams into soloist-sink (Docker only)
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

const PLAYER_METHODS: Record<ReceiverAction, string> = { play: "Play", pause: "Pause", next: "Next", previous: "Previous" };

let current: Receiver | null = null;
export function getReceiver(): Receiver | null {
  return current;
}

export function receiverName(deviceName: string): string {
  const base = deviceName.trim();
  return base ? `${base}-bt` : "";
}

// close() is async in dbus-native; callers only need the connection torn down, not to wait for it.
function closeBus(b: MessageBus): void {
  try { b.close().catch(() => {}); } catch {}
}

function withTimeout<T>(p: Promise<T>, ms = BLUEZ_TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("bluez timeout")), ms); });
  p.catch(() => {});
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

export function startBluetoothReceiver(hub: ReceiverHub, opts: ReceiverOptions = {}): Receiver {
  const connect = opts.connect ?? systemBus;
  const now = opts.now ?? Date.now;
  const deviceName = opts.deviceName ?? (() => "");
  const route = opts.route ?? (() => (isDockerMode() ? routeBluetoothInputs() : Promise.resolve()));
  const setTimer = opts.setTimer ?? ((fn, ms) => setInterval(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t) => clearInterval(t as NodeJS.Timeout));

  let enabled = false;
  let available = false;
  let error: string | null = null;
  let name = "";
  let bus: MessageBus | null = null;
  let agent: { remove(): Promise<void> } | null = null;
  let snapshot: ReceiverSnapshot = { adapter: null, powered: false, phones: [] };
  let lastFrame: BluetoothReceiverFrame | null = null;
  let wasStreaming = false;
  let spotifyPlaying: boolean | null = null; // null until the first status frame
  let lastTakeoverAt = -Infinity;
  let lastRouteAt = 0;
  let timer: unknown;
  let inflight: Promise<void> | null = null;
  let stopped = false;

  const getBus = (): MessageBus => {
    if (!bus) {
      const b = connect();
      b.connection.on("error", () => { if (bus === b) { bus = null; agent = null; } closeBus(b); });
      bus = b;
    }
    return bus;
  };

  const managed = async (b: MessageBus): Promise<Managed> => {
    const mgr = await b.getInterface("org.bluez", "/", "org.freedesktop.DBus.ObjectManager");
    return (await mgr.GetManagedObjects()) as Managed;
  };

  const setProp = async (b: MessageBus, path: string, iface: string, prop: string, sig: string, value: unknown) => {
    const props = await b.getInterface("org.bluez", path, "org.freedesktop.DBus.Properties");
    await props.Set(iface, prop, new Variant(sig, value));
  };

  const publish = (force = false) => {
    const next = buildFrame({ available, enabled, name, error, snapshot, now: now() });
    if (!force && !frameChanged(lastFrame, next)) return;
    lastFrame = next;
    hub.setProxyFrame(next as unknown as { type: string } & Record<string, unknown>);
  };

  const refresh = async () => {
    const b = getBus();
    const objects = await withTimeout(managed(b));
    snapshot = parseReceiver(objects);
    available = snapshot.adapter !== null;
  };

  const tick = (): Promise<void> => (inflight ??= (async () => {
    if (!enabled || stopped) return;
    try {
      await refresh();
    } catch (err) {
      available = false;
      snapshot = { adapter: null, powered: false, phones: [] };
      log.warn("bluetooth receiver: bluez unreachable: %s", (err as Error).message);
      bus = null;
      publish();
      return;
    }
    const streaming = snapshot.phones.some((p) => p.streaming);
    if (streaming && !wasStreaming) {
      // Bluetooth takes over: pause Spotify so the two never mix.
      log("phone started streaming; pausing Spotify");
      lastTakeoverAt = now();
      hub.inject({ type: "command", command: "pause" });
    }
    if (streaming && (!wasStreaming || now() - lastRouteAt >= ROUTE_EVERY_MS)) {
      lastRouteAt = now();
      await route().catch((e) => log.warn("routing the phone's audio failed: %s", (e as Error).message));
    }
    wasStreaming = streaming;
    publish();
  })().finally(() => { inflight = null; }));

  const registerAgent = async (b: MessageBus) => {
    if (agent) return;
    const a = await b.export(RECEIVER_AGENT_PATH, receiverAgentInterface());
    const mgr = await b.getInterface("org.bluez", "/org/bluez", "org.bluez.AgentManager1");
    try {
      await mgr.RegisterAgent(RECEIVER_AGENT_PATH, "NoInputNoOutput");
      await mgr.RequestDefaultAgent(RECEIVER_AGENT_PATH);
    } catch (err) {
      await a.remove().catch(() => {});
      throw err;
    }
    agent = a;
  };

  const unregisterAgent = async (b: MessageBus) => {
    if (!agent) return;
    const a = agent;
    agent = null;
    try {
      const mgr = await b.getInterface("org.bluez", "/org/bluez", "org.bluez.AgentManager1");
      await mgr.UnregisterAgent(RECEIVER_AGENT_PATH);
    } catch {}
    try { await a.remove(); } catch {}
  };

  const enable = async () => {
    const b = getBus();
    const objects = await withTimeout(managed(b)).catch(() => { throw new BluetoothError("failed", "Bluetooth is not available on this device"); });
    const adapter = lowestIndexAdapter(objects);
    if (!adapter) throw new BluetoothError("failed", "No Bluetooth adapter is available");
    try {
      await setProp(b, adapter, "org.bluez.Adapter1", "Powered", "b", true);
    } catch (err) {
      if (/rfkill/i.test((err as Error).message)) {
        throw new BluetoothError("failed", "Bluetooth is blocked (rfkill) on this device. Unblock it on the host, then try again.");
      }
      throw err;
    }
    await registerAgent(b);
    name = receiverName(deviceName());
    if (name) await setProp(b, adapter, "org.bluez.Adapter1", "Alias", "s", name);
    await setProp(b, adapter, "org.bluez.Adapter1", "PairableTimeout", "u", 0);
    await setProp(b, adapter, "org.bluez.Adapter1", "Pairable", "b", true);
    await setProp(b, adapter, "org.bluez.Adapter1", "DiscoverableTimeout", "u", 0);
    await setProp(b, adapter, "org.bluez.Adapter1", "Discoverable", "b", true);
  };

  const disable = async () => {
    const b = getBus();
    let objects: Managed | null = null;
    try { objects = await withTimeout(managed(b)); } catch {}
    const snap = objects ? parseReceiver(objects) : snapshot;
    if (snap.adapter) {
      await setProp(b, snap.adapter, "org.bluez.Adapter1", "Discoverable", "b", false).catch(() => {});
      await setProp(b, snap.adapter, "org.bluez.Adapter1", "Pairable", "b", false).catch(() => {});
      // An empty alias returns the adapter to the host's own name.
      await setProp(b, snap.adapter, "org.bluez.Adapter1", "Alias", "s", "").catch(() => {});
    }
    await unregisterAgent(b);
    // Phones must not be able to reconnect on their own: BlueZ skips the agent for trusted devices.
    for (const phone of snap.phones) {
      if (phone.trusted) await setProp(b, phone.path, "org.bluez.Device1", "Trusted", "b", false).catch(() => {});
      if (phone.connected) {
        try { await (await b.getInterface("org.bluez", phone.path, "org.bluez.Device1")).Disconnect(); } catch {}
      }
    }
  };

  const setEnabled = async (on: boolean): Promise<BluetoothReceiverFrame> => {
    if (on === enabled && !error) return lastFrame ?? buildFrame({ available, enabled, name, error, snapshot, now: now() });
    try {
      if (on) {
        await enable();
        enabled = true;
        error = null;
        wasStreaming = false;
        log("receiver on as '%s'", name || "(host name)");
      } else {
        enabled = false;
        await disable();
        error = null;
        snapshot = { ...snapshot, phones: snapshot.phones.map((p) => ({ ...p, connected: false, streaming: false, player: null })) };
        wasStreaming = false;
        log("receiver off");
      }
    } catch (err) {
      const e = err as Error;
      error = e instanceof BluetoothError ? e.message : `Bluetooth receiver: ${e.message}`;
      if (on) {
        // Don't leave a half-open receiver behind.
        enabled = false;
        await disable().catch(() => {});
      }
      publish(true);
      throw e instanceof BluetoothError ? e : new BluetoothError("failed", error);
    }
    if (on) await tick();
    publish(true);
    return lastFrame!;
  };

  const control = async (action: ReceiverAction): Promise<void> => {
    if (!enabled) throw new BluetoothError("failed", "The Bluetooth receiver is off");
    const method = PLAYER_METHODS[action];
    if (!method) throw new BluetoothError("failed", "Unknown action");
    await refresh().catch(() => {});
    const phone = activePhone(snapshot.phones);
    if (!phone?.player) throw new BluetoothError("not-found", "No phone is connected with a player to control");
    try {
      const player = await getBus().getInterface("org.bluez", phone.player.path, "org.bluez.MediaPlayer1");
      await withTimeout(Promise.resolve(player[method]()));
    } catch (err) {
      throw new BluetoothError("failed", `The phone didn't respond: ${(err as Error).message}`);
    }
    void tick();
  };

  // The last source to start wins: when Spotify starts playing while a phone is playing, pause the
  // phone (the reverse is the takeover in tick). Only a change from a known non-playing state
  // counts, so a status replayed on connect never pauses a phone.
  hub.observe?.((frame) => {
    if (frame.type !== "playback_state" && frame.type !== "playback_changed") return;
    const status = frame.message.status;
    if (typeof status !== "string") return;
    const playing = status === "playing";
    const started = playing && spotifyPlaying === false;
    spotifyPlaying = playing;
    if (!started || !enabled || stopped) return;
    if (now() - lastTakeoverAt < TAKEOVER_GRACE_MS) return;
    if (!snapshot.phones.some((p) => p.streaming || p.player?.status === "playing")) return;
    log("Spotify started playing; pausing the phone");
    void control("pause").catch((e) => log.warn("pausing the phone failed: %s", (e as Error).message));
  });

  timer = setTimer(() => void tick(), POLL_MS);
  (timer as { unref?: () => void } | undefined)?.unref?.();
  // Publish the initial "off" state so clients know the receiver exists.
  void (async () => {
    try { await refresh(); } catch { available = false; }
    publish(true);
  })();

  const receiver: Receiver = {
    frame: () => lastFrame ?? buildFrame({ available, enabled, name, error, snapshot, now: now() }),
    setEnabled,
    control,
    tick,
    sync: async () => {
      if (stopped) return;
      try { await refresh(); } catch { available = false; }
      publish();
    },
    stop: () => {
      stopped = true;
      clearTimer(timer);
      if (enabled) void disable().catch(() => {});
      if (bus) closeBus(bus);
      if (current === receiver) current = null;
    },
  };
  current = receiver;
  return receiver;
}
