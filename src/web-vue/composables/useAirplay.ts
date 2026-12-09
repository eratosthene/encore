import { onBeforeUnmount, onMounted, ref } from "vue";
import type { AirplayView } from "../../wire-contract";

const POLL_MS = 8000;
const EMPTY: AirplayView = { available: false, running: false, speakers: [], unresponsive: [], latency: "balanced", latencyMs: null, idleTimeoutSecs: 30, error: null };

const view = ref<AirplayView>(EMPTY);
const loaded = ref(false);
let users = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let inflight: Promise<void> | null = null;

function refresh(): Promise<void> {
  inflight ??= (async () => {
    try {
      const res = await fetch("/api/airplay", { credentials: "same-origin" });
      if (res.ok) view.value = await res.json();
      else if (!loaded.value) view.value = EMPTY;
    } catch {
      if (!loaded.value) view.value = EMPTY;
    } finally {
      loaded.value = true;
      inflight = null;
    }
  })();
  return inflight;
}

export async function airplayPost(path: string, body?: object): Promise<{ ok: boolean; error?: string; needsPin?: boolean }> {
  try {
    const res = await fetch(path, {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, ...data };
    if (res.status === 401) return { ok: false, error: "Your session has expired. Reload the page and sign in again." };
    return { ok: false, error: data?.error ?? `Request failed (${res.status})` };
  } catch {
    return { ok: false, error: "Couldn't reach Encore." };
  }
}

// One shared /api/airplay poll while any consumer is mounted: speakers appear and
// vanish as they wake, so the list is re-read rather than remembered.
export function useAirplay() {
  onMounted(() => {
    if (users++ > 0) return;
    void refresh();
    timer = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, POLL_MS);
  });
  onBeforeUnmount(() => {
    if (--users > 0) return;
    clearInterval(timer);
    timer = undefined;
  });
  return { view, loaded, refresh };
}
