<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { PhInfo, PhSpeakerHifi, PhTrash, PhWarning, PhXCircle, PhWifiHigh } from "@phosphor-icons/vue";
import ToggleSwitch from "./ToggleSwitch.vue";
import { airplayPost, useAirplay } from "../composables/useAirplay";
import type { AirplayLatency, AirplaySpeaker } from "../../wire-contract.ts";

const LATENCY_LABEL: Record<AirplayLatency, string> = {
  "low-latency": "Low latency (about 0.5 s). Needs wired or excellent Wi-Fi",
  balanced: "Balanced (about 1 s). Best for most homes",
  robust: "Robust (about 2 s). For weak or busy Wi-Fi",
};

const props = defineProps<{ outputOn: boolean }>();
// Fired after a speaker is switched on or off, with how many are now on, so the page can
// switch the AirPlay output row on/off with it and re-read the sink list.
const emit = defineEmits<{ (e: "active-changed", count: number): void }>();

const { view, loaded, refresh } = useAirplay();
const speakers = computed(() => view.value.speakers);
const busyName = ref<string | null>(null);
const failure = ref<{ title: string; message: string } | null>(null);

// Pairing: the speaker shows a PIN on its screen, which is typed here.
const pairDlg = ref<HTMLDialogElement | null>(null);
const pairInput = ref<HTMLInputElement | null>(null);
const pairTarget = ref<AirplaySpeaker | null>(null);
const pairStage = ref<"starting" | "password" | "pin" | "checking" | "failed">("starting");
const pairPin = ref("");
const pairPassword = ref("");
const pairError = ref("");

const forgetTarget = ref<AirplaySpeaker | null>(null);
const forgetDlg = ref<HTMLDialogElement | null>(null);

async function toggle(s: AirplaySpeaker) {
  if (busyName.value !== null) return;
  failure.value = null;
  busyName.value = s.name;
  const res = await airplayPost("/api/airplay/speaker", { name: s.name, active: !s.active });
  busyName.value = null;
  if (!res.ok) failure.value = { title: `Couldn't ${s.active ? "switch off" : "switch on"} ${s.name}.`, message: res.error ?? "" };
  await refresh();
  if (res.ok) emit("active-changed", speakers.value.filter((x) => x.active).length);
}

async function beginPair(s: AirplaySpeaker) {
  pairTarget.value = s;
  pairPin.value = "";
  pairPassword.value = "";
  pairError.value = "";
  pairStage.value = "starting";
  pairDlg.value?.showModal();
  if (s.needsPassword) { pairStage.value = "password"; return; }
  await startPair();
}

async function startPair() {
  const s = pairTarget.value;
  if (!s) return;
  pairError.value = "";
  pairStage.value = "starting";
  const res = await airplayPost("/api/airplay/pair", { name: s.name, ...(s.needsPassword ? { password: pairPassword.value } : {}) });
  if (!res.ok) { pairError.value = res.error ?? "Pairing failed."; pairStage.value = pairTarget.value?.needsPassword ? "password" : "failed"; return; }
  if (res.needsPin === false) return finishPair();
  pairStage.value = "pin";
  await nextTick();
  pairInput.value?.focus();
}

async function submitPin() {
  if (!pairPin.value.trim()) return;
  pairStage.value = "checking";
  pairError.value = "";
  const res = await airplayPost("/api/airplay/pair/pin", { pin: pairPin.value.trim() });
  if (res.ok) return finishPair();
  // The pairing process has ended; "Try again" starts a fresh one with a new PIN.
  pairError.value = res.error ?? "Pairing failed.";
  pairPin.value = "";
  pairStage.value = "failed";
}

async function finishPair() {
  pairDlg.value?.close();
  pairTarget.value = null;
  await refresh();
}

function cancelPair() {
  void airplayPost("/api/airplay/pair/cancel");
  pairDlg.value?.close();
  pairTarget.value = null;
}

function askForget(s: AirplaySpeaker) {
  forgetTarget.value = s;
  forgetDlg.value?.showModal();
}
async function confirmForget() {
  const s = forgetTarget.value;
  forgetDlg.value?.close();
  if (!s) return;
  busyName.value = s.name;
  const res = await airplayPost("/api/airplay/forget", { name: s.name });
  busyName.value = null;
  if (!res.ok) failure.value = { title: `Couldn't forget ${s.name}.`, message: res.error ?? "" };
  await refresh();
  if (res.ok) emit("active-changed", speakers.value.filter((x) => x.active).length);
}

const offsetSaved = ref<string | null>(null);
async function saveOffset(s: AirplaySpeaker, raw: string) {
  const ms = Math.round(Number(raw) || 0);
  if (ms === s.latencyOffsetMs) return;
  failure.value = null;
  const res = await airplayPost("/api/airplay/speaker/offset", { name: s.name, latencyOffsetMs: ms });
  if (!res.ok) failure.value = { title: `Couldn't set the delay for ${s.name}.`, message: res.error ?? "" };
  else {
    s.latencyOffsetMs = ms; // show the saved value at once; the re-read below confirms it
    offsetSaved.value = s.name;
  }
  await refresh();
}

async function saveSettings(patch: { latency?: AirplayLatency; idleTimeoutSecs?: number }) {
  failure.value = null;
  const res = await airplayPost("/api/airplay/settings", patch);
  if (!res.ok) failure.value = { title: "Couldn't save AirPlay settings.", message: res.error ?? "" };
  await refresh();
}

const keepConnected = computed(() => view.value.idleTimeoutSecs === 0);
const anyActive = computed(() => speakers.value.some((s) => s.active));

function stateText(s: AirplaySpeaker): string {
  if (s.needsPairing) return "Needs pairing";
  if (!s.found) return "Not found on the network";
  if (!s.active) return s.paired ? "Paired" : "Ready";
  switch (s.state) {
    case "streaming": return "Playing";
    case "connecting": return "Connecting…";
    case "retrying": return "Not reachable, retrying";
    case "in-use": return "In use by another device";
    default: return "On";
  }
}
</script>

<template>
  <section v-if="loaded && view.available" class="card sect">
    <header class="sect-head">
      <div>
        <div class="sect-title">AirPlay 2</div>
        <div class="sect-sub">Speakers and TVs that support AirPlay 2, such as many Rokus. Switch on the ones to play to; they share the <b>AirPlay</b> output above.</div>
      </div>
      <div class="sect-action"><button type="button" class="btn" @click="refresh">Scan again</button></div>
    </header>

    <div v-if="failure" class="hint bad sect-alert" role="alert">
      <PhXCircle :size="16" weight="fill" />
      <div class="grow"><b>{{ failure.title }}</b> {{ failure.message }}</div>
    </div>
    <div v-if="view.error" class="hint warn sect-alert">
      <PhWarning :size="16" weight="fill" />
      <div class="grow"><b>Couldn't look for speakers.</b> {{ view.error }} Encore needs <code>avahi-daemon</code> on the host and the host's /run/dbus mounted into the container.</div>
    </div>

    <div v-if="speakers.length" class="list">
      <div v-for="s in speakers" :key="s.id" class="out" :class="s.active ? 'on' : 'off'">
        <div class="out-head">
          <div class="tile" :class="{ live: s.active }"><PhSpeakerHifi :size="19" weight="fill" /></div>
          <div class="meta">
            <div class="name" :title="s.name">{{ s.name }}</div>
            <div class="kind">{{ s.model || "AirPlay 2 speaker" }} · {{ stateText(s) }}</div>
          </div>
          <div class="acts">
            <button v-if="s.needsPairing" type="button" class="btn" @click="beginPair(s)">Pair</button>
            <ToggleSwitch v-else :on="s.active" :label="`Play to ${s.name}`" @toggle="toggle(s)" />
            <button v-if="s.paired" type="button" class="btn iconbtn" :aria-label="`Forget ${s.name}`" title="Forget pairing" :disabled="busyName !== null" @click="askForget(s)"><PhTrash :size="16" weight="fill" /></button>
          </div>
        </div>
        <div v-if="s.active" class="sub">
          <label class="flabel" :for="`ap-off-${s.id}`">Delay (ms)</label>
          <input :id="`ap-off-${s.id}`" class="field delay" type="number" min="-1000" max="1000" step="10"
            :value="s.latencyOffsetMs" @change="saveOffset(s, ($event.target as HTMLInputElement).value)" />
          <span class="stamp">{{ offsetSaved === s.name ? "Saved. Applies when the speaker next reconnects." : "Delays this speaker relative to the others." }}</span>
        </div>
        <div v-if="s.lastError && s.active" class="hint warn inrow"><PhWarning :size="16" weight="fill" /><div class="grow">{{ s.lastError }}</div></div>
      </div>
    </div>
    <p v-else class="empty"><b>No AirPlay 2 speakers found.</b> Make sure the speaker or TV is on, on the same network, and supports AirPlay 2. Some Rokus don't.</p>
    <p v-if="view.unresponsive.length" class="empty-search">Seen but not answering (often waking up): {{ view.unresponsive.join(", ") }}</p>

    <div class="settings">
      <div class="srow">
        <label class="flabel" for="ap-latency">Latency</label>
        <select id="ap-latency" class="field" :value="view.latency" @change="saveSettings({ latency: ($event.target as HTMLSelectElement).value as AirplayLatency })">
          <option v-for="(label, k) in LATENCY_LABEL" :key="k" :value="k">{{ label }}</option>
        </select>
      </div>
      <label class="srow check">
        <input type="checkbox" :checked="keepConnected" @change="saveSettings({ idleTimeoutSecs: ($event.target as HTMLInputElement).checked ? 0 : 30 })" />
        <span>Keep speakers connected between songs. Otherwise the first second after a pause is cut off.</span>
      </label>
      <div v-if="anyActive && !props.outputOn" class="hint warn" role="alert">
        <PhWarning :size="16" weight="fill" />
        <div><b>The AirPlay output is switched off, so nothing will play yet.</b> Switch on <b>AirPlay</b> in the outputs list above, then Save.</div>
      </div>
      <div v-if="anyActive" class="hint">
        <PhInfo :size="16" weight="fill" />
        <div><b>AirPlay plays about 1.1 s late.</b> To line a hardware output up with it, give that output a <b>Delay</b> of about 1100 ms, then adjust by ear. Changing latency restarts the AirPlay output.</div>
      </div>
    </div>

    <dialog ref="pairDlg" class="confirm" aria-labelledby="ap-pair-title" @cancel.prevent="cancelPair">
      <template v-if="pairTarget">
        <h2 id="ap-pair-title" class="confirm-title">Pair {{ pairTarget.name }}</h2>
        <p v-if="pairStage === 'password'" class="confirm-body">This speaker is protected by a password. Enter it to pair.</p>
        <p v-else-if="pairStage === 'starting'" class="confirm-body"><PhWifiHigh :size="15" weight="fill" /> Asking the speaker to show a PIN…</p>
        <p v-else-if="pairStage !== 'failed'" class="confirm-body">Type the PIN shown on {{ pairTarget.name }}'s screen. You only do this once.</p>
        <p v-if="pairError" class="hint bad" role="alert"><PhXCircle :size="16" weight="fill" /><span class="grow">{{ pairError }}</span></p>
        <form v-if="pairStage === 'password'" @submit.prevent="startPair">
          <label class="flabel" for="ap-pass">Password</label>
          <input id="ap-pass" v-model="pairPassword" class="field pinfield" type="password" autocomplete="off" />
          <div class="confirm-actions"><button type="button" class="btn" @click="cancelPair">Cancel</button><button type="submit" class="btn pri" :disabled="!pairPassword">Pair</button></div>
        </form>
        <div v-else-if="pairStage === 'failed'" class="confirm-actions">
          <button type="button" class="btn" @click="cancelPair">Close</button>
          <button type="button" class="btn pri" @click="startPair">Try again</button>
        </div>
        <form v-else @submit.prevent="submitPin">
          <label class="flabel" for="ap-pin">PIN</label>
          <input id="ap-pin" ref="pairInput" v-model="pairPin" class="field pinfield" autocomplete="off" inputmode="numeric" maxlength="16" :disabled="pairStage !== 'pin'" />
          <div class="confirm-actions">
            <button type="button" class="btn" @click="cancelPair">Cancel</button>
            <button type="submit" class="btn pri" :disabled="pairStage !== 'pin' || !pairPin.trim()">{{ pairStage === "checking" ? "Checking…" : "Pair" }}</button>
          </div>
        </form>
      </template>
    </dialog>

    <dialog ref="forgetDlg" class="confirm" aria-labelledby="ap-forget-title">
      <h2 id="ap-forget-title" class="confirm-title">Forget {{ forgetTarget?.name }}?</h2>
      <p class="confirm-body">Encore stops playing to it and removes its pairing. To use it again you'll pair it again with a new PIN.</p>
      <div class="confirm-actions">
        <button type="button" class="btn" @click="forgetDlg?.close()">Cancel</button>
        <button type="button" class="btn pri-warn" @click="confirmForget">Forget</button>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.sect { padding: 22px; margin-bottom: 18px; }
.sect-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 16px; }
.sect-title { font-family: var(--disp); font-size: 16px; font-weight: 700; letter-spacing: -.01em; }
.sect-sub { font-size: 12.5px; color: var(--dim); margin-top: 2px; }
.sect-action { flex: 0 0 auto; }
.list { display: flex; flex-direction: column; gap: 10px; }
.out { border: 1px solid var(--line); border-radius: 12px; background: var(--sub); overflow: hidden; }
.out-head { display: flex; align-items: center; gap: 14px; padding: 12px 14px; }
.tile { width: 38px; height: 38px; border-radius: 9px; flex: 0 0 auto; display: flex; align-items: center; justify-content: center; background: var(--line); color: var(--faint); }
.tile.live { background: var(--ind); color: var(--on-ind); }
.meta { flex: 1; min-width: 0; }
.name { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.off .name { color: var(--dim); }
.kind { font-size: 12px; color: var(--faint); margin-top: 2px; }
.acts { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
.iconbtn { width: 36px; height: 36px; padding: 0; justify-content: center; color: var(--dim); }
.iconbtn:hover { color: var(--bad); border-color: var(--bad); }
.hint { display: flex; gap: 10px; align-items: flex-start; font-size: 12.5px; line-height: 1.5; color: var(--dim); background: var(--sub); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
.hint svg { flex: 0 0 auto; margin-top: 1px; color: var(--faint); }
.hint b { color: var(--txt); font-weight: 600; }
.hint .grow { flex: 1; }
.hint.bad { background: var(--bad-s); border-color: transparent; color: var(--bad); align-items: center; margin-bottom: 12px; }
.hint.bad svg, .hint.bad b { color: var(--bad); }
.hint.warn { background: var(--warn-s); border-color: transparent; color: var(--warn); }
.hint.warn b, .hint.warn svg { color: var(--warn); }
.sect-alert { margin-bottom: 12px; }
.inrow { margin: 0 14px 12px; }
.sub { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 0 14px 12px 66px; }
.sub .flabel { margin: 0; }
.delay { width: 120px; max-width: 100%; }
.stamp { font-size: 12px; color: var(--faint); }
.empty, .empty-search { font-size: 13px; line-height: 1.5; color: var(--dim); padding: 4px 0; margin: 0; }
.empty b { color: var(--txt); font-weight: 600; }
.settings { margin-top: 18px; display: flex; flex-direction: column; gap: 12px; }
.srow { display: flex; flex-direction: column; gap: 6px; }
.srow.check { flex-direction: row; align-items: flex-start; gap: 10px; font-size: 13px; color: var(--dim); }
.srow select { max-width: 420px; }
.confirm {
  border: 1px solid var(--line2); border-radius: 16px; background: var(--card); color: var(--txt);
  box-shadow: var(--sh2); padding: 22px; max-width: 380px; width: calc(100% - 40px);
}
.confirm::backdrop { background: rgba(20, 20, 30, .45); }
.confirm-title { font-family: var(--disp); font-size: 16px; font-weight: 700; margin: 0 0 8px; letter-spacing: -.01em; }
.confirm-body { font-size: 13px; color: var(--dim); line-height: 1.5; margin: 0 0 16px; display: flex; align-items: center; gap: 6px; }
.confirm-actions { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
.pinfield { width: 100%; margin-bottom: 16px; font-variant-numeric: tabular-nums; letter-spacing: .08em; box-sizing: border-box; }
@media (max-width: 640px) {
  .out-head { flex-wrap: wrap; row-gap: 10px; }
  .meta { flex-basis: calc(100% - 52px); }
  .name { white-space: normal; overflow-wrap: anywhere; }
  .acts { margin-left: auto; }
}
</style>
