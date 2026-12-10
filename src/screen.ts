// The local touchscreen page (/screen): the loopback-only "screen tier" and the client for
// the host helper that sets the backlight and powers the Pi off. Kept free of HTTP wiring
// so auth.ts and web.ts can both depend on it. See docs/adr/0037-screen-tier-and-host-helper.md.

import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import type { IncomingMessage } from "node:http";
import { safeStrEqual } from "./util.js";

// Generated at process start and held only in memory: it is embedded into /screen for a local
// browser and never written to the Config File, so a restart invalidates it (the kiosk page
// reloads and picks the new one up).
export const screenToken = randomBytes(24).toString("hex");

const LOOPBACK_ADDRS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
// Any of these means a proxy sits in front of us, so a loopback peer address says nothing
// about where the request really came from.
const FORWARD_HEADERS = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"];

function hostName(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    return end === -1 ? h : h.slice(0, end + 1);
  }
  const colon = h.indexOf(":");
  return colon === -1 ? h : h.slice(0, colon);
}

// True only for a request that really originates on this machine: the peer is loopback, no
// proxy headers are present, and the Host is a loopback name. The last two matter because an
// operator may put a reverse proxy on the same host (ADR-0007), which makes every remote
// request look like it came from 127.0.0.1.
export function isLocalRequest(req: IncomingMessage): boolean {
  const peer = req.socket?.remoteAddress ?? "";
  if (!LOOPBACK_ADDRS.has(peer)) return false;
  for (const h of FORWARD_HEADERS) if (req.headers[h] !== undefined) return false;
  const host = req.headers["host"];
  if (typeof host !== "string" || !LOOPBACK_HOSTS.has(hostName(host))) return false;
  return true;
}

export function screenTokenValid(presented: string | null | undefined, token = screenToken): boolean {
  if (!presented || !token) return false;
  return safeStrEqual(presented, token);
}

// The screen API credential: `x-screen-token`, or the same Bearer token the WebSocket uses.
export function presentedScreenToken(req: IncomingMessage): string | null {
  const h = req.headers["x-screen-token"];
  if (typeof h === "string" && h) return h;
  const auth = req.headers["authorization"];
  if (auth && auth.startsWith("Bearer ")) return auth.slice("Bearer ".length);
  return null;
}

export function screenApiAllowed(req: IncomingMessage): boolean {
  return isLocalRequest(req) && screenTokenValid(presentedScreenToken(req));
}

export const POWER_ACTIONS = ["poweroff", "reboot"] as const;
export type PowerAction = (typeof POWER_ACTIONS)[number];

export function parsePowerAction(v: unknown): PowerAction | null {
  return (POWER_ACTIONS as readonly string[]).includes(v as string) ? (v as PowerAction) : null;
}

// A backlight percentage of the panel's range. The floor keeps the only control surface
// visible: 0 would black out the screen with no way to see the controls that undo it.
export const MIN_BACKLIGHT_PERCENT = 3;

export function parseBacklightPercent(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(MIN_BACKLIGHT_PERCENT, Math.round(n)));
}

export class HelperError extends Error {}

// One request line, one reply line over the helper's unix socket (a tiny whitelist protocol,
// see deploy/screen/encore-screend.py). Rejects on a missing socket, timeout, or `err ...`.
export function helperRequest(socketPath: string, line: string, timeoutMs = 3000): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = connect(socketPath);
    let buf = "";
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new HelperError("helper timed out"))), timeoutMs);
    sock.setEncoding("utf8");
    sock.on("connect", () => sock.write(line.replace(/[\r\n]/g, " ") + "\n"));
    sock.on("data", (d: string) => {
      buf += d;
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      const reply = buf.slice(0, nl).trim();
      done(() => (reply.startsWith("ok") ? resolve(reply.slice(2).trim()) : reject(new HelperError(reply.replace(/^err\s*/, "") || "helper error"))));
    });
    sock.on("error", (e: Error) => done(() => reject(new HelperError(`helper unavailable: ${e.message}`))));
    sock.on("end", () => done(() => reject(new HelperError("helper closed the connection"))));
  });
}
