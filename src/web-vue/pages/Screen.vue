<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  PhSun, PhMoon, PhMicrophoneStage, PhSlidersHorizontal, PhPlay, PhPause, PhSkipBack, PhSkipForward,
  PhShuffle, PhRepeat, PhRepeatOnce, PhSpeakerSimpleHigh, PhSpeakerSimpleX, PhMusicNotesSimple,
  PhBluetooth, PhBluetoothConnected,
} from "@phosphor-icons/vue";
import { usePlayback } from "../composables/usePlayback";
import { fmtTime } from "../lib/wire";
import { fetchSyncedLyrics, currentIndex, type LyricLine } from "../lib/overlay-engine";
import { effectivePercent, screenLevel } from "../lib/screenLevel";
import { boot, initialSettings, screenApi, type OutputTrim, type ScreenSettings } from "../lib/screenApi";
import Marquee from "../components/Marquee.vue";
import ScreenSheet from "../components/screen/ScreenSheet.vue";

// The local touchscreen "Now Playing" page (800x480, kiosk). Served only to the Pi itself;
// see docs/adr/0038-screen-tier-and-host-helper.md. Kept light on purpose: a Pi 3 has 1 GB.
const { state, positionMs, btPositionMs, btShown, start, sendCommand } = usePlayback();
start();

const settings = ref<ScreenSettings>(initialSettings());
const outputs = ref<OutputTrim[]>([]);
const sheetOpen = ref(false);
const sheetMessage = ref("");
const powerNotice = ref("");
const toast = ref("");
let toastTimer: number | undefined;

function notice(text: string) {
  toast.value = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.value = ""), 2600);
}

// ---------- playback ----------
// Two sources can play here: Spotify (Soloist) and a phone over the Bluetooth receiver (ADR-0039).
// The phone is shown while it plays, and while it is paused if it was the last thing to play.
const bt = computed(() => state.bt);
const fromPhone = computed(() => btShown());
// When another device is the active Spotify Connect device Soloist still reports that device's
// playback, so show "nothing playing" instead of a stranger's track (auth_state.is_active).
const idle = computed(() => !fromPhone.value && state.active === false);
const track = computed(() => {
  if (fromPhone.value && bt.value?.track) return { uri: "", art: "", ...bt.value.track };
  return idle.value ? null : state.track;
});
const connected = computed(() => state.connected);
// Spotify's own controls (seek, shuffle, repeat, volume) mean nothing for a phone's stream.
const spotifyReady = computed(() => state.connected && !idle.value && !fromPhone.value);
const ready = computed(() => (fromPhone.value ? state.connected && !!bt.value?.canControl : state.connected && !idle.value));
const playing = computed(() => (fromPhone.value ? !!bt.value?.playing : !idle.value && state.playing));
const position = computed(() => (fromPhone.value ? btPositionMs.value : positionMs.value));
const duration = computed(() => track.value?.durationMs ?? 0);
const trackKey = computed(() => (track.value ? track.value.uri || `${track.value.artist}|${track.value.title}` : ""));
const artStyle = computed(() => (track.value?.art ? { backgroundImage: `url("${encodeURI(track.value.art)}")` } : {}));

const receiverOn = computed(() => !!bt.value?.enabled);
const emptyHint = computed(() => {
  const b = bt.value;
  if (b?.enabled && !fromPhone.value) {
    return b.device ? `${b.device} is connected. Press play on your phone` : `Connect your phone to “${b.name || "this device"}” over Bluetooth`;
  }
  return idle.value ? "Choose this device in Spotify to play here" : "Start something from Spotify";
});

const dragging = ref(false);
const dragMs = ref(0);
const shownMs = computed(() => Math.min(duration.value, Math.max(0, dragging.value ? dragMs.value : position.value)));
function onSeekInput(e: Event) {
  dragging.value = true;
  dragMs.value = Number((e.target as HTMLInputElement).value);
}
function onSeekChange(e: Event) {
  sendCommand("seek", { position_ms: Math.round(Number((e.target as HTMLInputElement).value)) });
  dragging.value = false;
}
const volume = computed(() => Math.round(state.volume ?? 0));
function onVolume(e: Event) {
  sendCommand("set_volume", { volume: Number((e.target as HTMLInputElement).value) });
}
// Transport goes to the phone's player or to Soloist, whichever is showing.
function phoneControl(action: "play" | "pause" | "next" | "previous") {
  screenApi.receiverControl(action).catch((e: Error) => notice(e.message));
}
function togglePlay() {
  if (fromPhone.value) phoneControl(playing.value ? "pause" : "play");
  else sendCommand(playing.value ? "pause" : "play");
}
function skipPrev() {
  if (fromPhone.value) phoneControl("previous");
  else sendCommand("skip_prev");
}
function skipNext() {
  if (fromPhone.value) phoneControl("next");
  else sendCommand("skip_next");
}

const receiverBusy = ref(false);
async function toggleReceiver() {
  if (receiverBusy.value) return;
  receiverBusy.value = true;
  touch();
  try {
    await screenApi.setReceiver(!receiverOn.value);
    notice(receiverOn.value ? "Bluetooth receiver on" : "Bluetooth receiver off");
  } catch (e) {
    notice((e as Error).message);
  } finally {
    receiverBusy.value = false;
  }
}
function cycleRepeat() {
  const next = state.repeat === "off" ? "context" : state.repeat === "context" ? "track" : "off";
  if (next === "context") sendCommand("set_repeat_context", { enabled: true });
  else if (next === "track") sendCommand("set_repeat_track", { enabled: true });
  else {
    sendCommand("set_repeat_context", { enabled: false });
    sendCommand("set_repeat_track", { enabled: false });
  }
}

// ---------- theme ----------
const theme = computed(() => settings.value.theme);
function toggleTheme() {
  saveSettings({ theme: theme.value === "dark" ? "light" : "dark" });
}
watch(theme, (t) => { document.documentElement.dataset.theme = t; });

// ---------- settings, trims, power ----------
async function saveSettings(patch: Partial<ScreenSettings>) {
  Object.assign(settings.value, patch);
  try {
    const r = await screenApi.saveSettings(patch);
    Object.assign(settings.value, r.screen);
    sheetMessage.value = "";
  } catch (e) {
    sheetMessage.value = `Not saved: ${(e as Error).message}`;
  }
}
async function loadState() {
  try {
    const r = await screenApi.state();
    Object.assign(settings.value, r.screen);
    outputs.value = r.outputs;
  } catch { /* inert when opened outside the kiosk */ }
}
async function onTrim(node: string, db: number) {
  const o = outputs.value.find((x) => x.name === node);
  if (o) o.trimDb = db;
  try {
    outputs.value = (await screenApi.setTrim(node, db)).outputs;
    sheetMessage.value = "";
  } catch (e) {
    sheetMessage.value = `Not applied: ${(e as Error).message}`;
  }
}
async function onPower(action: "poweroff" | "reboot") {
  try {
    await screenApi.power(action);
    sheetOpen.value = false;
    powerNotice.value = action === "poweroff" ? "Powering off. It is safe to unplug once the activity light stops." : "Rebooting…";
  } catch (e) {
    sheetMessage.value = `Could not ${action === "poweroff" ? "power off" : "reboot"}: ${(e as Error).message}`;
  }
}
function openSheet() {
  sheetMessage.value = "";
  sheetOpen.value = true;
  void loadState();
}

// ---------- lyrics ----------
type LyricsState = "idle" | "loading" | "ok" | "none" | "error";
const lyricsOpen = ref(false);
const lyrics = ref<LyricLine[]>([]);
const lyricsState = ref<LyricsState>("idle");
const timingOffsetMs = Number((boot.overlay as { timingOffsetMs?: number } | undefined)?.timingOffsetMs) || 0;

watch(trackKey, async (key) => {
  lyrics.value = [];
  const t = track.value;
  if (!key || !t) { lyricsState.value = "idle"; return; }
  lyricsState.value = "loading";
  try {
    const lines = await fetchSyncedLyrics(t);
    if (trackKey.value !== key) return;
    lyrics.value = lines ?? [];
    lyricsState.value = lines && lines.length ? "ok" : "none";
  } catch {
    if (trackKey.value === key) lyricsState.value = "error";
  }
}, { immediate: true });

// Another device took over playback: leave the lyrics view too.
watch(idle, (v) => { if (v) lyricsOpen.value = false; });

// A lookup that finds nothing (or fails) turns the view back off with a short message.
watch(lyricsState, (st) => {
  if (!lyricsOpen.value || (st !== "none" && st !== "error")) return;
  lyricsOpen.value = false;
  notice(st === "none" ? "No lyrics" : "Lyrics unavailable");
});
function toggleLyrics() {
  if (lyricsOpen.value) { lyricsOpen.value = false; return; }
  if (!track.value) { notice("Nothing playing"); return; }
  if (lyricsState.value === "none") { notice("No lyrics"); return; }
  if (lyricsState.value === "error") { notice("Lyrics unavailable"); return; }
  lyricsOpen.value = true;
}
const lyricIdx = computed(() =>
  lyrics.value.length ? currentIndex(lyrics.value, Math.max(0, position.value + timingOffsetMs) / 1000) : -1);
const lyricLines = computed(() => {
  const i = lyricIdx.value;
  return [-1, 0, 1, 2].map((d) => {
    const line = lyrics.value[i + d];
    return { key: `${trackKey.value}:${i + d}`, text: line?.text ?? "", cls: d === 0 ? "cur" : d < 0 ? "past" : "next" };
  });
});

// ---------- dimming ----------
const now = ref(Date.now());
const lastActivity = ref(Date.now());
const touch = () => { lastActivity.value = Date.now(); };
watch(trackKey, touch);
watch(playing, (p) => { if (p) touch(); });
const level = computed(() => screenLevel({
  playing: playing.value,
  lyricsOpen: lyricsOpen.value || sheetOpen.value,
  nowMs: now.value,
  lastActivityMs: lastActivity.value,
  idleMs: settings.value.idleMinutes * 60_000,
}));
const targetPercent = computed(() =>
  effectivePercent(settings.value.brightness, level.value, settings.value.dimPercent, settings.value.idlePercent));

let sentPercent = -1;
function applyBacklight(force = false) {
  const p = targetPercent.value;
  if (!force && p === sentPercent) return;
  sentPercent = p;
  screenApi.setBacklight(p).catch(() => { sentPercent = -1; });
}
watch(targetPercent, () => applyBacklight());

let clock: number | undefined;
let reapply: number | undefined;
onMounted(() => {
  void loadState();
  applyBacklight(true);
  clock = window.setInterval(() => { now.value = Date.now(); }, 1000);
  // The helper may have restarted or the first call may have raced boot; re-assert now and then.
  reapply = window.setInterval(() => applyBacklight(true), 30_000);
  document.addEventListener("pointerdown", touch, true);
});
onBeforeUnmount(() => {
  clearInterval(clock);
  clearInterval(reapply);
  clearTimeout(toastTimer);
  document.removeEventListener("pointerdown", touch, true);
});
</script>

<template>
  <div class="screen" :class="{ lyr: lyricsOpen }">
    <div v-if="lyricsOpen" class="lyr-bg" :style="artStyle" aria-hidden="true"></div>
    <div v-if="lyricsOpen" class="lyr-scrim" aria-hidden="true"></div>

    <header class="top">
      <span v-if="!connected" class="pill" role="status">Reconnecting…</span>
      <span class="grow"></span>
      <button v-if="bt?.available" type="button" class="ib" :class="{ on: receiverOn }" :aria-pressed="receiverOn" :disabled="receiverBusy"
        :aria-label="receiverOn ? 'Turn Bluetooth receiver off' : 'Turn Bluetooth receiver on'" @click="toggleReceiver">
        <PhBluetoothConnected v-if="bt?.device" :size="28" weight="fill" /><PhBluetooth v-else :size="28" weight="fill" />
      </button>
      <button type="button" class="ib" :aria-label="theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'" @click="toggleTheme">
        <PhSun v-if="theme === 'dark'" :size="28" weight="fill" /><PhMoon v-else :size="28" weight="fill" />
      </button>
      <button type="button" class="ib" :class="{ on: lyricsOpen }" aria-label="Lyrics" :aria-pressed="lyricsOpen" @click="toggleLyrics">
        <PhMicrophoneStage :size="28" weight="fill" />
      </button>
      <button type="button" class="ib" aria-label="Screen settings" @click="openSheet">
        <PhSlidersHorizontal :size="28" weight="fill" />
      </button>
    </header>

    <main v-if="!lyricsOpen" class="face">
      <div class="art" :style="artStyle">
        <PhBluetoothConnected v-if="fromPhone && !track?.art" :size="96" weight="fill" class="art-ph" />
        <PhMusicNotesSimple v-else-if="!track?.art" :size="96" weight="fill" class="art-ph" />
      </div>
      <div class="col">
        <template v-if="track">
          <Marquee class="title" :text="track.title" />
          <Marquee class="artist" :text="[track.artist, track.album].filter(Boolean).join(' — ')" />
          <div v-if="fromPhone" class="src"><PhBluetoothConnected :size="18" weight="fill" />{{ bt?.device }}</div>
        </template>
        <template v-else>
          <div class="title">Nothing playing</div>
          <div class="artist">{{ emptyHint }}</div>
        </template>

        <div class="seek">
          <span class="t">{{ fmtTime(shownMs) }}</span>
          <input type="range" aria-label="Position" min="0" :max="duration || 1" step="1000" :value="shownMs" :disabled="!spotifyReady || !duration" @input="onSeekInput" @change="onSeekChange" />
          <span class="t r">{{ fmtTime(duration) }}</span>
        </div>

        <div class="transport">
          <button type="button" class="tb sm" :class="{ on: state.shuffle }" aria-label="Shuffle" :disabled="!spotifyReady" @click="sendCommand('set_shuffle', { enabled: !state.shuffle })"><PhShuffle :size="28" weight="bold" /></button>
          <button type="button" class="tb" aria-label="Previous track" :disabled="!ready" @click="skipPrev"><PhSkipBack :size="36" weight="fill" /></button>
          <button type="button" class="tb play" :aria-label="playing ? 'Pause' : 'Play'" :disabled="!ready" @click="togglePlay">
            <PhPause v-if="playing" :size="44" weight="fill" /><PhPlay v-else :size="44" weight="fill" />
          </button>
          <button type="button" class="tb" aria-label="Next track" :disabled="!ready" @click="skipNext"><PhSkipForward :size="36" weight="fill" /></button>
          <button type="button" class="tb sm" :class="{ on: state.repeat !== 'off' }" :aria-label="`Repeat: ${state.repeat}`" :disabled="!spotifyReady" @click="cycleRepeat">
            <PhRepeatOnce v-if="state.repeat === 'track'" :size="28" weight="bold" /><PhRepeat v-else :size="28" weight="bold" />
          </button>
        </div>

        <div class="vol">
          <PhSpeakerSimpleX v-if="volume === 0" :size="26" weight="fill" /><PhSpeakerSimpleHigh v-else :size="26" weight="fill" />
          <input type="range" aria-label="Volume" min="0" max="100" step="1" :value="volume" :disabled="!spotifyReady" @change="onVolume" />
          <span class="t r">{{ volume }}</span>
        </div>
      </div>
    </main>

    <main v-else class="lyrics-view">
      <div v-if="lyricsState === 'loading'" class="lyr-wait">Loading lyrics…</div>
      <div v-else class="lyr-lines" aria-live="polite">
        <div v-for="l in lyricLines" :key="l.key" class="ln" :class="l.cls">{{ l.text || " " }}</div>
      </div>
      <div class="mini">
        <div class="mini-meta" v-if="track"><b>{{ track.title }}</b> <span>{{ track.artist }}</span></div>
        <div class="mini-btns">
          <button type="button" class="tb" aria-label="Previous track" :disabled="!ready" @click="skipPrev"><PhSkipBack :size="32" weight="fill" /></button>
          <button type="button" class="tb play sm2" :aria-label="playing ? 'Pause' : 'Play'" :disabled="!ready" @click="togglePlay">
            <PhPause v-if="playing" :size="36" weight="fill" /><PhPlay v-else :size="36" weight="fill" />
          </button>
          <button type="button" class="tb" aria-label="Next track" :disabled="!ready" @click="skipNext"><PhSkipForward :size="32" weight="fill" /></button>
        </div>
        <div class="bar" aria-hidden="true"><i :style="{ width: duration ? `${Math.min(100, (shownMs / duration) * 100)}%` : '0%' }"></i></div>
      </div>
    </main>

    <div v-if="toast" class="toast" role="status">{{ toast }}</div>

    <ScreenSheet
      v-if="sheetOpen" :settings="settings" :outputs="outputs" :message="sheetMessage"
      @close="sheetOpen = false" @settings="saveSettings" @trim="onTrim" @power="onPower"
    />

    <!-- While dimmed, the first touch only wakes the screen: nothing underneath is pressed. -->
    <div v-if="level !== 'active'" class="wake" @pointerdown.prevent="touch"></div>

    <div v-if="powerNotice" class="shutdown" role="status">{{ powerNotice }}</div>
  </div>
</template>

<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: var(--bg); }
body { color: var(--txt); font-family: var(--sans); -webkit-user-select: none; user-select: none; touch-action: manipulation; }
</style>

<style scoped>
.screen { position: fixed; inset: 0; display: flex; flex-direction: column; background: var(--bg); color: var(--txt); overflow: hidden; }
.top { position: relative; z-index: 5; display: flex; align-items: center; gap: 10px; padding: 10px 14px 0 18px; height: 70px; flex: 0 0 auto; }
.grow { flex: 1; }
.pill { padding: 6px 14px; border-radius: 999px; background: var(--warn-s); color: var(--warn); font: 600 15px var(--sans); }
.ib {
  width: 56px; height: 56px; display: grid; place-items: center; border-radius: 16px; cursor: pointer;
  background: var(--card); color: var(--txt); border: 1px solid var(--line);
}
.ib.on { background: var(--ind-s); border-color: var(--ind); color: var(--link); }
.face { flex: 1; min-height: 0; display: flex; gap: 28px; align-items: center; padding: 0 26px 22px; }
.art {
  flex: 0 0 auto; width: 320px; height: 320px; border-radius: 20px; background: var(--card) center / cover no-repeat;
  border: 1px solid var(--line); display: grid; place-items: center; box-shadow: var(--sh2);
}
.art-ph { color: var(--faint); }
.col { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 4px; }
.title { font: 700 32px/1.15 var(--disp); }
.artist { font: 500 19px/1.3 var(--sans); color: var(--dim); margin-bottom: 8px; }
.src { display: flex; align-items: center; gap: 8px; margin: -2px 0 8px; font: 600 15px var(--sans); color: var(--link); }
.seek, .vol { display: grid; align-items: center; gap: 12px; }
.seek { grid-template-columns: 54px 1fr 54px; }
.vol { grid-template-columns: 30px 1fr 34px; color: var(--dim); }
.t { font: 500 15px var(--sans); color: var(--dim); font-variant-numeric: tabular-nums; }
.t.r { text-align: right; }
input[type="range"] { width: 100%; height: 48px; margin: 0; background: transparent; accent-color: var(--ind); touch-action: pan-y; }
.transport { display: flex; align-items: center; justify-content: space-between; margin: 2px 0; }
.tb {
  width: 72px; height: 72px; display: grid; place-items: center; border-radius: 50%; border: 0; cursor: pointer;
  background: transparent; color: var(--txt);
}
.tb.sm { width: 60px; height: 60px; color: var(--dim); }
.tb.on { color: var(--link); background: var(--ind-s); }
.tb.play { width: 92px; height: 92px; background: var(--ind); color: var(--on-ind); }
.tb.play.sm2 { width: 72px; height: 72px; }
.tb:disabled { opacity: .4; }

.lyr-bg { position: absolute; inset: 0; background: center / cover no-repeat; }
/* Opacity only (no blur or backdrop-filter): cheap on a Pi 3 and keeps any art readable. */
.lyr-scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, .74); }
.lyrics-view { position: relative; z-index: 2; flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: space-between; padding: 0 30px 16px; color: #fff; }
.lyr-wait { margin: auto; font: 500 22px var(--sans); color: rgba(255, 255, 255, .7); }
.lyr-lines { margin: auto 0; text-align: center; display: flex; flex-direction: column; gap: 14px; }
.ln { font: 700 30px/1.25 var(--disp); overflow-wrap: anywhere; }
.ln.past { opacity: .35; font-size: 24px; }
.ln.cur { opacity: 1; font-size: 40px; }
.ln.next { opacity: .6; font-size: 28px; }
.mini { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 12px; position: relative; padding-top: 12px; }
.mini-meta { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 16px; color: rgba(255, 255, 255, .75); }
.mini-meta b { color: #fff; margin-right: 6px; }
.mini-btns { display: flex; align-items: center; gap: 12px; }
.mini .tb { color: #fff; }
.mini .tb.play { background: var(--ind); color: var(--on-ind); }
.bar { grid-column: 1 / -1; height: 4px; border-radius: 2px; background: rgba(255, 255, 255, .22); overflow: hidden; }
.bar i { display: block; height: 100%; background: var(--ind); }

.toast {
  position: absolute; z-index: 40; left: 50%; bottom: 36px; transform: translateX(-50%); padding: 14px 26px; border-radius: 999px;
  background: var(--card); border: 1px solid var(--line2); color: var(--txt); font: 600 20px var(--sans); box-shadow: var(--sh2);
}
.wake { position: fixed; inset: 0; z-index: 80; background: transparent; }
.shutdown {
  position: fixed; inset: 0; z-index: 100; display: grid; place-items: center; padding: 40px; text-align: center;
  background: #000; color: #fff; font: 600 26px/1.4 var(--sans);
}
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
</style>
