import type { ReceiverAction } from "../../wire-contract";

// The local touchscreen's API client. Every call carries the per-boot token the server embedded
// in /screen; without it (the page opened in an ordinary browser) calls are inert.
export interface ScreenSettings {
  enabled: boolean;
  theme: "dark" | "light";
  brightness: number;
  dimPercent: number;
  idlePercent: number;
  idleMinutes: number;
}

export interface OutputTrim {
  name: string;
  description: string;
  trimDb: number;
  defaultTrimDb: number;
}

interface Boot {
  token?: string;
  screen?: Partial<ScreenSettings>;
  overlay?: Record<string, unknown>;
}

export const boot: Boot = (window as unknown as { __ENCORE_SCREEN__?: Boot }).__ENCORE_SCREEN__ ?? {};

export const DEFAULT_SETTINGS: ScreenSettings = {
  enabled: true, theme: "dark", brightness: 100, dimPercent: 50, idlePercent: 25, idleMinutes: 1,
};

export function initialSettings(): ScreenSettings {
  return { ...DEFAULT_SETTINGS, ...(boot.screen ?? {}) };
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!boot.token) throw new Error("no screen token");
  const r = await fetch(path, {
    method,
    headers: { "x-screen-token": boot.token, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || `HTTP ${r.status}`);
  return data as T;
}

export const screenApi = {
  state: () => call<{ screen: ScreenSettings; outputs: OutputTrim[] }>("GET", "/api/screen/state"),
  saveSettings: (patch: Partial<ScreenSettings>) => call<{ screen: ScreenSettings }>("PUT", "/api/screen/settings", patch),
  setBacklight: (percent: number) => call<{ ok: true; percent: number }>("PUT", "/api/screen/brightness", { percent }),
  setTrim: (node: string, db: number) => call<{ outputs: OutputTrim[] }>("PUT", "/api/screen/trim", { node, db }),
  power: (action: "poweroff" | "reboot") => call<{ ok: true }>("POST", "/api/screen/power", { action }),
  setReceiver: (enabled: boolean) => call<{ ok: true }>("PUT", "/api/screen/receiver", { enabled }),
  receiverControl: (action: ReceiverAction) => call<{ ok: true }>("POST", "/api/screen/receiver/control", { action }),
};
