<script setup lang="ts">
import { computed, ref } from "vue";
import { PhPower, PhArrowClockwise, PhX, PhSun, PhSpeakerSimpleHigh } from "@phosphor-icons/vue";
import HoldButton from "./HoldButton.vue";
import type { OutputTrim, ScreenSettings } from "../../lib/screenApi";

// One bottom sheet for the local controls: display brightness and dimming, the DAC output
// level, and soft power-off/reboot. Everything it changes is persisted by the page.
const props = defineProps<{ settings: ScreenSettings; outputs: OutputTrim[]; message: string }>();
const emit = defineEmits<{
  close: [];
  settings: [patch: Partial<ScreenSettings>];
  trim: [node: string, db: number];
  power: [action: "poweroff" | "reboot"];
}>();

type Tab = "display" | "sound" | "power";
const tab = ref<Tab>("display");
const tabs: [Tab, string][] = [["display", "Display"], ["sound", "Sound"], ["power", "Power"]];

const num = (e: Event) => Number((e.target as HTMLInputElement).value);
const outputs = computed(() => props.outputs);
const dbLabel = (db: number) => (db === 0 ? "0 dB" : `${db > 0 ? "+" : "−"}${Math.abs(db).toFixed(1).replace(/\.0$/, "")} dB`);
</script>

<template>
  <div class="scrim" @pointerdown.self="emit('close')">
    <section class="sheet" role="dialog" aria-label="Screen settings">
      <header>
        <div class="tabs" role="tablist">
          <button v-for="[id, label] in tabs" :key="id" type="button" role="tab" :aria-selected="tab === id" :class="{ on: tab === id }" @click="tab = id">{{ label }}</button>
        </div>
        <button type="button" class="x" aria-label="Close" @click="emit('close')"><PhX :size="26" weight="bold" /></button>
      </header>

      <div v-if="tab === 'display'" class="pane">
        <label class="row">
          <span class="lab"><PhSun :size="22" weight="fill" /> Brightness</span>
          <input type="range" min="5" max="100" step="1" :value="settings.brightness" @change="emit('settings', { brightness: num($event) })" />
          <output>{{ settings.brightness }}%</output>
        </label>
        <label class="row">
          <span class="lab">Dimmed while playing</span>
          <input type="range" min="5" max="100" step="5" :value="settings.dimPercent" @change="emit('settings', { dimPercent: num($event) })" />
          <output>{{ settings.dimPercent }}%</output>
        </label>
        <label class="row">
          <span class="lab">Idle (paused)</span>
          <input type="range" min="5" max="100" step="5" :value="settings.idlePercent" @change="emit('settings', { idlePercent: num($event) })" />
          <output>{{ settings.idlePercent }}%</output>
        </label>
        <p class="hint">Dims after {{ settings.idleMinutes }} min without a touch or a track change; those levels are a percentage of the brightness above.</p>
      </div>

      <div v-else-if="tab === 'sound'" class="pane">
        <p v-if="!outputs.length" class="hint">No adjustable audio outputs were found.</p>
        <label v-for="o in outputs" :key="o.name" class="row">
          <span class="lab"><PhSpeakerSimpleHigh :size="22" weight="fill" /> {{ o.description }}</span>
          <input type="range" min="-40" max="0" step="0.5" :value="o.trimDb" @change="emit('trim', o.name, num($event))" />
          <output>{{ dbLabel(o.trimDb) }}</output>
        </label>
        <p class="hint">Output level is a cut applied before the DAC, so it protects the receiver whatever the volume slider or the Spotify app is set to. Default for a HiFiBerry is −12 dB.</p>
      </div>

      <div v-else class="pane power">
        <HoldButton @confirm="emit('power', 'poweroff')"><PhPower :size="28" weight="bold" /> Hold to power off</HoldButton>
        <HoldButton @confirm="emit('power', 'reboot')"><PhArrowClockwise :size="28" weight="bold" /> Hold to reboot</HoldButton>
        <p class="hint">Powering off cannot be undone from this screen; the Pi has to be switched back on by hand.</p>
      </div>

      <p v-if="message" class="msg" role="status">{{ message }}</p>
    </section>
  </div>
</template>

<style scoped>
.scrim { position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, .55); display: flex; align-items: flex-end; }
.sheet {
  width: 100%; max-height: 92%; overflow: auto; background: var(--card); border-top: 1px solid var(--line2);
  border-radius: 22px 22px 0 0; padding: 12px 22px 18px; color: var(--txt);
}
header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.tabs { display: flex; gap: 8px; }
.tabs button {
  min-height: 48px; padding: 0 22px; border-radius: 14px; border: 1px solid var(--line2); background: var(--sub);
  color: var(--dim); font: 600 17px var(--sans); cursor: pointer;
}
.tabs button.on { background: var(--ind-s); border-color: var(--ind); color: var(--link); }
.x { width: 52px; height: 52px; display: grid; place-items: center; border-radius: 14px; border: 1px solid var(--line2); background: var(--sub); color: var(--txt); cursor: pointer; }
.pane { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; }
.row { display: grid; grid-template-columns: 230px 1fr 76px; align-items: center; gap: 16px; min-height: 58px; font: 500 17px var(--sans); }
.lab { display: flex; align-items: center; gap: 10px; min-width: 0; }
output { text-align: right; font-variant-numeric: tabular-nums; color: var(--dim); }
input[type="range"] { width: 100%; height: 44px; accent-color: var(--ind); background: transparent; }
.hint { margin: 4px 0 0; color: var(--dim); font-size: 14px; line-height: 1.4; }
.power { gap: 12px; }
.msg { margin: 8px 0 0; color: var(--warn); font-size: 15px; }
</style>
