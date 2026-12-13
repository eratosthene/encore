<script setup lang="ts">
import { computed, ref } from "vue";
import { PhBluetooth, PhBluetoothConnected, PhInfo, PhTrash, PhXCircle } from "@phosphor-icons/vue";
import ToggleSwitch from "./ToggleSwitch.vue";
import { usePlayback } from "../composables/usePlayback";

// Receive audio from a phone over Bluetooth (ADR-0038). The state comes live from the proxy's
// "bluetooth_receiver" frame on the main WebSocket; this card only sends the commands.
const { state } = usePlayback();
const rx = computed(() => state.bt);
const busy = ref(false);
const failure = ref("");

async function post(path: string, body: unknown): Promise<boolean> {
  failure.value = "";
  try {
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return true;
    failure.value = (await res.json().catch(() => ({}))).error || `Request failed (${res.status})`;
  } catch {
    failure.value = "Couldn't reach Encore.";
  }
  return false;
}

async function toggle() {
  if (busy.value || !rx.value) return;
  busy.value = true;
  await post("/api/bluetooth/receiver", { enabled: !rx.value.enabled });
  busy.value = false;
}

async function forget(address: string) {
  if (busy.value) return;
  busy.value = true;
  await post("/api/bluetooth/forget", { address });
  busy.value = false;
}

const status = computed(() => {
  const r = rx.value;
  if (!r?.enabled) return null;
  if (r.streaming) return { label: "Streaming", cls: "ok" };
  if (r.device) return { label: "Connected", cls: "ok" };
  return { label: "Waiting for a phone", cls: "idle" };
});
</script>

<template>
  <section v-if="rx?.available" class="card sect">
    <header class="sect-head">
      <div>
        <div class="sect-title">Bluetooth receiver</div>
        <div class="sect-sub">Play music from your phone through this device. Off until you switch it on.</div>
      </div>
      <div class="sect-action">
        <span v-if="status" class="pill" :class="status.cls">{{ status.label }}</span>
        <ToggleSwitch :on="rx.enabled" label="Bluetooth receiver" @toggle="toggle" />
      </div>
    </header>

    <div v-if="failure || rx.error" class="hint bad" role="alert">
      <PhXCircle :size="16" weight="fill" /><div class="grow">{{ failure || rx.error }}</div>
    </div>

    <div v-if="rx.enabled" class="hint">
      <PhInfo :size="16" weight="fill" />
      <div class="grow">
        On your phone, open Bluetooth settings and pair with <b>{{ rx.name || "this device" }}</b>. While the receiver is on,
        anyone nearby can pair with it, so switch it off when you're done. Starting playback on your phone pauses Spotify here.
      </div>
    </div>
    <p v-else class="empty">Switching it on makes this device discoverable to phones. Phones that are paired stay known, but can only connect while it is on.</p>

    <div v-if="rx.phones.length" class="list">
      <div v-for="p in rx.phones" :key="p.address" class="out">
        <div class="out-head">
          <div class="tile" :class="{ live: p.connected }">
            <PhBluetoothConnected v-if="p.connected" :size="19" weight="fill" /><PhBluetooth v-else :size="19" weight="fill" />
          </div>
          <div class="meta">
            <div class="name" :class="{ live: p.connected }" :title="p.name">{{ p.name }}</div>
            <div class="mac">{{ p.address }}<template v-if="p.streaming"> · playing</template></div>
          </div>
          <button type="button" class="btn iconbtn" :disabled="busy" :aria-label="`Forget ${p.name}`" title="Forget this phone" @click="forget(p.address)">
            <PhTrash :size="16" weight="fill" />
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sect { padding: 22px; margin-bottom: 18px; }
.sect-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 16px; }
.sect-title { font-family: var(--disp); font-size: 16px; font-weight: 700; letter-spacing: -.01em; }
.sect-sub { font-size: 12.5px; color: var(--dim); margin-top: 2px; }
.sect-action { flex: 0 0 auto; display: flex; align-items: center; gap: 12px; }
.list { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }
.out { border: 1px solid var(--line); border-radius: 12px; background: var(--sub); overflow: hidden; }
.out-head { display: flex; align-items: center; gap: 14px; padding: 12px 14px; }
.tile { width: 38px; height: 38px; border-radius: 9px; flex: 0 0 auto; display: flex; align-items: center; justify-content: center; background: var(--line); color: var(--faint); }
.tile.live { background: var(--ind); color: var(--on-ind); }
.meta { flex: 1; min-width: 0; }
.name { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--dim); }
.name.live { color: var(--txt); }
.mac { font-size: 12px; color: var(--faint); margin-top: 2px; font-variant-numeric: tabular-nums; }
.iconbtn { width: 36px; height: 36px; padding: 0; justify-content: center; color: var(--dim); }
.iconbtn:hover { color: var(--bad); border-color: var(--bad); }
.hint { display: flex; gap: 10px; align-items: flex-start; font-size: 12.5px; line-height: 1.5; color: var(--dim); background: var(--sub); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
.hint svg { flex: 0 0 auto; margin-top: 1px; color: var(--faint); }
.hint b { color: var(--txt); font-weight: 600; }
.hint .grow { flex: 1; }
.hint.bad { background: var(--bad-s); border-color: transparent; color: var(--bad); align-items: center; margin-bottom: 12px; }
.hint.bad svg { color: var(--bad); }
.pill { white-space: nowrap; }
.pill::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.pill.ok { background: var(--ok-s); color: var(--ok); }
.pill.idle { background: var(--line); color: var(--dim); }
.empty { font-size: 13px; line-height: 1.5; color: var(--dim); padding: 4px 0; margin: 0; }
</style>
