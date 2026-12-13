import { reactive, ref } from "vue";
import { readTrack, readPlayback, readQueue, applyAnchor, nowMs, type Track } from "../lib/wire";
import type { BluetoothReceiverFrame } from "../../wire-contract";

interface PlaybackState {
  track: Track | null;
  queue: Track[];
  playing: boolean;
  anchorMs: number;
  anchorAt: number;
  speed: number;
  volume: number | null;
  shuffle: boolean;
  repeat: string;
  connected: boolean;
  // Soloist's auth_state.is_active: is this the active Spotify Connect device? null until known.
  active: boolean | null;
  // The Bluetooth receiver's latest frame (ADR-0039), null until the proxy has sent one. Kept apart
  // from Soloist's state: a phone's player is a second source, not a Soloist frame.
  bt: BluetoothReceiverFrame | null;
  // When each source last started playing (browser clock). The later one is what the Pi was last
  // playing, which decides what a paused screen should show.
  btStartedAt: number;
  spotifyStartedAt: number;
}

const state = reactive<PlaybackState>({
  track: null, queue: [], playing: false,
  anchorMs: 0, anchorAt: 0, speed: 0,
  volume: null, shuffle: false, repeat: "off",
  connected: false, active: null,
  bt: null, btStartedAt: 0, spotifyStartedAt: 0,
});

// A 500ms tick drives interpolated position without re-anchoring on every read.
const positionMs = ref(0);
// The phone's position, interpolated from the host's timestamp (the /screen page runs on the same host).
const btPositionMs = ref(0);

// The Bluetooth source is shown while a phone is playing, and while it is paused if it was the last
// thing to play. Needs a track: a connected phone with nothing queued has nothing to show.
function btShown(): boolean {
  const bt = state.bt;
  if (!bt || !bt.enabled || !bt.device || !bt.track) return false;
  return bt.streaming || bt.playing || state.btStartedAt > state.spotifyStartedAt;
}

function isStale(): boolean {
  return !state.connected && state.track !== null;
}

function onBluetoothFrame(bt: BluetoothReceiverFrame) {
  const was = state.bt;
  const wasPlaying = !!was && (was.streaming || was.playing);
  state.bt = bt;
  if (bt.enabled && (bt.streaming || bt.playing) && !wasPlaying) state.btStartedAt = Date.now();
  btPositionMs.value = btPosition();
}

function btPosition(): number {
  const bt = state.bt;
  if (!bt || bt.positionMs === null) return 0;
  const elapsed = bt.playing ? Math.max(0, Date.now() - bt.timestampMs) : 0;
  return Math.max(0, bt.positionMs + elapsed);
}

function onFrame(msg: any) {
  if (msg.type === "bluetooth_receiver") return onBluetoothFrame(msg as BluetoothReceiverFrame);
  // auth_state arrives when Soloist connects; device_changed when the active Spotify Connect
  // device changes afterwards (Soloist does not re-send auth_state then). Both carry is_active.
  if (msg.type === "auth_state") {
    state.active = msg.logged_in === false ? false : typeof msg.is_active === "boolean" ? msg.is_active : state.active;
  } else if (msg.type === "device_changed" && typeof msg.is_active === "boolean") {
    state.active = msg.is_active;
  }
  const t = readTrack(msg);
  if (t) state.track = t;
  const q = readQueue(msg);
  if (q) state.queue = q;
  const p = readPlayback(msg);
  applyAnchor(state, p);
  const wasPlaying = state.playing;
  state.playing = typeof p.playing === "boolean" ? p.playing : state.speed > 0;
  if (state.playing && !wasPlaying) state.spotifyStartedAt = Date.now();
  if (p.volume !== null) state.volume = p.volume;
  if (msg.options) {
    if (typeof msg.options.shuffle === "boolean") state.shuffle = msg.options.shuffle;
    if (typeof msg.options.repeat === "string") state.repeat = msg.options.repeat;
  }
}

let ws: WebSocket | null = null;
let backoffMs = 1000;
const BACKOFF_MAX_MS = 15000;
let started = false;
let failedConnects = 0; // consecutive sockets that closed without ever opening

// The /screen page's token is minted per Encore start, so after Encore restarts a long-lived
// kiosk page holds a dead token and every reconnect is rejected. Once connecting keeps failing,
// look at what the server would serve now and reload only if its token has changed (never when
// Encore is merely down, which would trade the page for a browser error screen).
async function reloadIfTokenChanged(current: string) {
  try {
    const res = await fetch(location.pathname, { cache: "no-store" });
    if (!res.ok) return;
    const fresh = /"token":"([a-f0-9]+)"/.exec(await res.text())?.[1];
    if (fresh && fresh !== current) location.reload();
  } catch { /* Encore is down: keep retrying the socket */ }
}

function connect() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  // The local touchscreen page (/screen) carries a per-boot token instead of a session cookie.
  const token = (window as unknown as { __ENCORE_SCREEN__?: { token?: string } }).__ENCORE_SCREEN__?.token;
  ws = new WebSocket(`${proto}//${location.host}/${token ? `?token=${encodeURIComponent(token)}` : ""}`);
  let opened = false;
  ws.onopen = () => { opened = true; failedConnects = 0; state.connected = true; backoffMs = 1000; };
  ws.onclose = () => {
    state.connected = false;
    if (!opened && token && ++failedConnects >= 2) void reloadIfTokenChanged(token);
    // Freeze where playback had got to; the replayed state on reconnect re-anchors it.
    state.anchorMs = nowMs(state);
    state.anchorAt = Date.now();
    state.speed = 0;
    setTimeout(connect, backoffMs);
    backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS);
  };
  ws.onerror = () => ws?.close();
  ws.onmessage = (ev) => {
    let msg: any;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
    onFrame(msg);
  };
}

// Idempotent: the shell calls start() once; extra callers just receive the shared state.
function start() {
  if (started) return;
  started = true;
  connect();
  setInterval(() => {
    positionMs.value = nowMs(state);
    btPositionMs.value = btPosition();
  }, 500);
}

export function sendCommand(command: string, extra?: Record<string, unknown>) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: "command", command, ...(extra || {}) }));
}

export function usePlayback() {
  return { state, positionMs, btPositionMs, btShown, isStale, start, sendCommand };
}
