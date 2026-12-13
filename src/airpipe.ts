import { execFile, spawn, type ChildProcess } from "node:child_process";
import { makeLog } from "./log.js";
import { isDockerMode } from "./runtime.js";
import type { AirplayLatency, AirplaySpeaker, AirplayView } from "./wire-contract.js";

// AirPlay 2 output via airpipe (ADR-0036). airpipe runs as an s6 service in the
// container's PipeWire and exposes one Audio/Sink for its whole speaker group. This
// module only drives its CLI (list/status/config/add/remove/unpair/pair); it never
// edits airpipe's TOML files itself.

const log = makeLog("airpipe");

// airpipe's node.name (config default `output.node_name`); selected like any other sink.
export const AIRPIPE_NODE = "airpipe";
// Pairing keys and config.toml/devices.toml live in <this>/airpipe on the persistent /config mount.
export const AIRPIPE_XDG_CONFIG_HOME = "/config";
const AIRPIPE_SERVICE = "/run/service/airpipe";
const S6_SVC = "/command/s6-svc";

export const LATENCIES: readonly AirplayLatency[] = ["low-latency", "balanced", "robust"];
export const PAIR_TIMEOUT_MS = 60_000;

export type AirpipeErrorKind = "unavailable" | "bad-request" | "not-found" | "needs-pairing" | "busy" | "failed";

export class AirpipeError extends Error {
  constructor(public kind: AirpipeErrorKind, message: string) {
    super(message);
  }
}

export type AirpipeRunner = (args: string[]) => Promise<string>;
export type AirpipeSpawner = (args: string[]) => ChildProcess;
export type ServiceRestarter = () => Promise<void>;

const airpipeEnv = () => ({
  ...process.env,
  XDG_CONFIG_HOME: AIRPIPE_XDG_CONFIG_HOME,
  XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || "/run/pipewire",
});

export const defaultRun: AirpipeRunner = (args) =>
  new Promise((resolve, reject) => {
    execFile("airpipe", args, { env: airpipeEnv(), timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      const msg = (stderr || stdout || err.message).toString().trim().split("\n").pop() ?? err.message;
      reject(new AirpipeError("failed", msg));
    });
  });

const defaultSpawn: AirpipeSpawner = (args) =>
  spawn("airpipe", args, { env: airpipeEnv(), stdio: ["pipe", "pipe", "pipe"] });

export const defaultRestart: ServiceRestarter = () =>
  new Promise((resolve, reject) => {
    execFile(S6_SVC, ["-r", AIRPIPE_SERVICE], (err) => {
      if (err) {
        log.error("airpipe restart failed: %s", err.message);
        reject(new AirpipeError("failed", "couldn't restart airpipe"));
      } else {
        log("airpipe restarted");
        resolve();
      }
    });
  });

// True where airpipe can exist: Docker mode with the binary on PATH. Cached per process.
let availability: Promise<boolean> | null = null;
export function airpipeAvailable(run: AirpipeRunner = defaultRun): Promise<boolean> {
  if (!isDockerMode()) return Promise.resolve(false);
  availability ??= run(["--version"]).then(() => true, () => false);
  return availability;
}
export function resetAirpipeAvailability(): void {
  availability = null;
}

function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    throw new AirpipeError("failed", "airpipe returned unreadable output");
  }
}

interface Found {
  id: string;
  name: string;
  model: string;
  address: string;
  needsPairing: boolean;
  paired: boolean;
  needsPassword: boolean;
}

export function parseFound(text: string): { speakers: Found[]; unresponsive: string[] } {
  const j = parseJson(text);
  const speakers = (Array.isArray(j?.speakers) ? j.speakers : [])
    .filter((s: any) => s && j && typeof s.name === "string" && s.airplay2 !== false)
    .map((s: any): Found => ({
      id: String(s.id ?? s.name),
      name: s.name,
      model: String(s.model ?? ""),
      address: String(s.address ?? ""),
      needsPairing: s.needs_pairing === true,
      paired: s.paired === true,
      needsPassword: s.needs_password === true,
    }));
  return { speakers, unresponsive: Array.isArray(j?.unresponsive) ? j.unresponsive.map(String) : [] };
}

export interface AirpipeSettings {
  speakers: string[];
  latency: AirplayLatency;
  latencyMs: number | null;
  idleTimeoutSecs: number;
  offsets: Record<string, number>; // per-speaker latency_offset_ms, keyed by lower-cased name
}

export const MAX_OFFSET_MS = 1000;

export function parseSettings(text: string): AirpipeSettings {
  // `airpipe config --json` wraps the settings: {api, config_file, config: {output, audio, ...}}.
  const raw = parseJson(text);
  const j = raw?.config ?? raw;
  const lat = j?.audio?.latency;
  return {
    speakers: Array.isArray(j?.output?.speakers) ? j.output.speakers.map(String) : [],
    latency: LATENCIES.includes(lat) ? lat : "balanced",
    latencyMs: typeof j?.audio?.latency_ms === "number" ? j.audio.latency_ms : null,
    idleTimeoutSecs: typeof j?.audio?.idle_timeout_secs === "number" ? j.audio.idle_timeout_secs : 30,
    offsets: Object.fromEntries(
      (Array.isArray(raw?.devices) ? raw.devices : [])
        .filter((d: any) => typeof d?.name === "string" && typeof d?.latency_offset_ms === "number")
        .map((d: any) => [d.name.toLowerCase(), d.latency_offset_ms]),
    ),
  };
}

interface StatusSpeaker { name: string; state: string; lastError: string | null }
export function parseStatus(text: string): { running: boolean; speakers: StatusSpeaker[] } {
  const j = parseJson(text);
  return {
    running: j?.running === true,
    speakers: (Array.isArray(j?.speakers) ? j.speakers : []).map((s: any) => ({
      name: String(s?.name ?? ""),
      state: String(s?.state ?? ""),
      lastError: typeof s?.last_error === "string" ? s.last_error : null,
    })),
  };
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Speakers on the network merged with the active list from config.toml. An active
// speaker that isn't currently discovered stays listed (found: false) so it can be
// switched off.
export function mergeSpeakers(
  found: Found[],
  settings: AirpipeSettings,
  status: { running: boolean; speakers: StatusSpeaker[] },
): AirplaySpeaker[] {
  const out: AirplaySpeaker[] = found.map((f) => {
    const st = status.speakers.find((s) => sameName(s.name, f.name));
    return {
      id: f.id, name: f.name, model: f.model, found: true,
      paired: f.paired, needsPairing: f.needsPairing && !f.paired, needsPassword: f.needsPassword,
      active: settings.speakers.some((n) => sameName(n, f.name)),
      latencyOffsetMs: settings.offsets[f.name.toLowerCase()] ?? 0,
      state: st?.state ?? null, lastError: st?.lastError ?? null,
    };
  });
  for (const n of settings.speakers) {
    if (out.some((s) => sameName(s.name, n))) continue;
    const st = status.speakers.find((s) => sameName(s.name, n));
    out.push({
      id: n, name: n, model: "", found: false, paired: false, needsPairing: false, needsPassword: false,
      active: true, latencyOffsetMs: settings.offsets[n.toLowerCase()] ?? 0, state: st?.state ?? null, lastError: st?.lastError ?? null,
    });
  }
  return out;
}

export async function getAirplayView(run: AirpipeRunner = defaultRun): Promise<AirplayView> {
  if (!(await airpipeAvailable(run))) {
    return { available: false, running: false, speakers: [], unresponsive: [], latency: "balanced", latencyMs: null, idleTimeoutSecs: 30, error: null };
  }
  const [list, cfg, status] = await Promise.allSettled([
    run(["list", "--json"]), run(["config", "--json"]), run(["status", "--json"]),
  ]);
  const settings = cfg.status === "fulfilled" ? parseSettings(cfg.value) : { speakers: [], latency: "balanced" as const, latencyMs: null, idleTimeoutSecs: 30, offsets: {} };
  const st = status.status === "fulfilled" ? parseStatus(status.value) : { running: false, speakers: [] };
  let found: Found[] = [];
  let unresponsive: string[] = [];
  let error: string | null = null;
  if (list.status === "fulfilled") ({ speakers: found, unresponsive } = parseFound(list.value));
  else error = (list.reason as Error).message;
  return {
    available: true, running: st.running, speakers: mergeSpeakers(found, settings, st), unresponsive,
    latency: settings.latency, latencyMs: settings.latencyMs, idleTimeoutSecs: settings.idleTimeoutSecs, error,
  };
}

// Turn one speaker on or off. The sink must appear (first speaker) or disappear (last
// speaker) via a service restart; any other change is a live reload that airpipe applies
// itself, without dropping the sink.
export async function setSpeakerActive(
  name: unknown,
  active: unknown,
  run: AirpipeRunner = defaultRun,
  restart: ServiceRestarter = defaultRestart,
): Promise<void> {
  if (typeof name !== "string" || !name.trim() || typeof active !== "boolean") throw new AirpipeError("bad-request", "speaker name and active flag required");
  if (!(await airpipeAvailable(run))) throw new AirpipeError("unavailable", "AirPlay isn't available in this install");
  const before = parseSettings(await run(["config", "--json"])).speakers;
  const isActive = before.some((n) => sameName(n, name));
  if (isActive === active) return;
  if (active) {
    const { speakers } = parseFound(await run(["list", "--json"]));
    const f = speakers.find((s) => sameName(s.name, name));
    if (!f) throw new AirpipeError("not-found", `${name} isn't on the network right now`);
    if (f.needsPairing && !f.paired) throw new AirpipeError("needs-pairing", `${f.name} needs pairing first`);
  }
  await run([active ? "add" : "remove", "--", name]);
  const after = active ? before.length + 1 : before.length - 1;
  if ((before.length === 0) !== (after === 0)) await restart();
}

export async function setAirplaySettings(
  s: { latency?: unknown; idleTimeoutSecs?: unknown },
  run: AirpipeRunner = defaultRun,
  restart: ServiceRestarter = defaultRestart,
): Promise<void> {
  if (!(await airpipeAvailable(run))) throw new AirpipeError("unavailable", "AirPlay isn't available in this install");
  const ops: string[][] = [];
  if (s.latency !== undefined) {
    if (!LATENCIES.includes(s.latency as AirplayLatency)) throw new AirpipeError("bad-request", "latency must be low-latency, balanced or robust");
    // An explicit latency_ms would override the profile.
    ops.push(["config", "unset", "audio.latency_ms"], ["config", "set", "audio.latency", s.latency as string]);
  }
  if (s.idleTimeoutSecs !== undefined) {
    const n = s.idleTimeoutSecs;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 86_400) throw new AirpipeError("bad-request", "idle timeout must be 0-86400 seconds");
    ops.push(["config", "set", "audio.idle_timeout_secs", String(n)]);
  }
  if (ops.length === 0) return;
  for (const args of ops) await run(args);
  await restart();
}

// Per-speaker delay (airpipe's latency_offset_ms) to line this speaker up with the others
// in the group. airpipe reads it only when a speaker connects, so after saving it we
// reconnect the speaker if it is switched on: off then on (a live reload that leaves the
// rest of the group playing), or one service restart when it is the only speaker, since
// emptying the list would otherwise drop the sink twice.
export const RECONNECT_PAUSE_MS = 1500;

export async function setSpeakerOffset(
  name: unknown,
  ms: unknown,
  run: AirpipeRunner = defaultRun,
  restart: ServiceRestarter = defaultRestart,
  pauseMs: number = RECONNECT_PAUSE_MS,
): Promise<void> {
  if (typeof name !== "string" || !name.trim()) throw new AirpipeError("bad-request", "speaker name required");
  if (typeof ms !== "number" || !Number.isInteger(ms) || ms < -MAX_OFFSET_MS || ms > MAX_OFFSET_MS) {
    throw new AirpipeError("bad-request", `delay must be a whole number from -${MAX_OFFSET_MS} to ${MAX_OFFSET_MS} ms`);
  }
  if (!(await airpipeAvailable(run))) throw new AirpipeError("unavailable", "AirPlay isn't available in this install");
  await run(["config", "set-speaker", "--", name, "latency_offset_ms", String(ms)]);
  const active = parseSettings(await run(["config", "--json"])).speakers;
  if (!active.some((n) => sameName(n, name))) return;
  if (active.length === 1) return restart();
  await run(["remove", "--", name]);
  await new Promise((r) => setTimeout(r, pauseMs));
  await run(["add", "--", name]);
}

export async function forgetSpeaker(
  name: unknown,
  run: AirpipeRunner = defaultRun,
  restart: ServiceRestarter = defaultRestart,
): Promise<void> {
  if (typeof name !== "string" || !name.trim()) throw new AirpipeError("bad-request", "speaker name required");
  if (!(await airpipeAvailable(run))) throw new AirpipeError("unavailable", "AirPlay isn't available in this install");
  await setSpeakerActive(name, false, run, restart);
  await run(["unpair", "--", name]);
}

// One interactive `airpipe pair` at a time. The speaker shows a PIN on its screen and
// the child then prompts on stdout and reads one line from stdin.
interface PairSession {
  name: string;
  child: ChildProcess;
  timer: NodeJS.Timeout;
  output: string;
  done: Promise<{ ok: boolean; error?: string }>;
}
let pairing: PairSession | null = null;

function lastLine(s: string): string {
  return s.trim().split("\n").pop()?.trim() ?? "";
}

export async function startPairing(
  name: unknown,
  password?: unknown,
  spawnFn: AirpipeSpawner = defaultSpawn,
  run: AirpipeRunner = defaultRun,
): Promise<{ needsPin: boolean }> {
  if (typeof name !== "string" || !name.trim()) throw new AirpipeError("bad-request", "speaker name required");
  if (password !== undefined && (typeof password !== "string" || !password || password.length > 128)) throw new AirpipeError("bad-request", "bad password");
  if (!(await airpipeAvailable(run))) throw new AirpipeError("unavailable", "AirPlay isn't available in this install");
  if (pairing) throw new AirpipeError("busy", "A pairing is already in progress");
  const args = ["pair", ...(password ? ["--password", password as string] : []), "--", name];
  const child = spawnFn(args);
  const session: PairSession = { name, child, output: "", timer: undefined as unknown as NodeJS.Timeout, done: undefined as never };
  pairing = session;
  let settle!: (r: { ok: boolean; error?: string }) => void;
  session.done = new Promise((r) => { settle = r; });
  let prompted!: () => void;
  const promptSeen = new Promise<void>((r) => { prompted = r; });
  const onData = (d: Buffer) => {
    session.output += d.toString();
    if (/Enter the PIN/i.test(session.output)) prompted();
  };
  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  const finish = (r: { ok: boolean; error?: string }) => {
    clearTimeout(session.timer);
    if (pairing === session) pairing = null;
    settle(r);
    prompted();
  };
  session.timer = setTimeout(() => {
    child.kill();
    finish({ ok: false, error: "Pairing timed out" });
  }, PAIR_TIMEOUT_MS);
  child.on("error", (e) => finish({ ok: false, error: e.message }));
  child.on("close", (code) => {
    if (code === 0) finish({ ok: true });
    else finish({ ok: false, error: lastLine(session.output.replace(/Enter the PIN shown by[^:]*:\s*/i, "")) || "Pairing failed" });
  });
  await promptSeen;
  // Done before any prompt: a password pairing (or an already-paired speaker) needs no PIN.
  const early = await Promise.race([session.done, Promise.resolve(null)]);
  if (early) {
    if (!early.ok) throw new AirpipeError("failed", early.error ?? "Pairing failed");
    return { needsPin: false };
  }
  return { needsPin: true };
}

export async function submitPin(pin: unknown): Promise<void> {
  const s = pairing;
  if (!s) throw new AirpipeError("not-found", "No pairing in progress");
  if (typeof pin !== "string" || !/^[0-9A-Za-z-]{1,16}$/.test(pin)) throw new AirpipeError("bad-request", "Enter the PIN shown on the speaker");
  s.child.stdin?.write(`${pin}\n`);
  s.child.stdin?.end();
  const r = await s.done;
  if (!r.ok) throw new AirpipeError("failed", r.error ?? "Pairing failed");
}

export function cancelAirplayPairing(): void {
  const s = pairing;
  if (!s) return;
  s.child.kill();
}

export function pairingInProgress(): string | null {
  return pairing?.name ?? null;
}
