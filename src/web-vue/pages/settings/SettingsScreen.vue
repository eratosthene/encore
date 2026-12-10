<script setup lang="ts">
import { useConfig } from "../../composables/useConfig";
import SectionCard from "../../components/SectionCard.vue";
import LoadingState from "../../components/LoadingState.vue";
import ToggleSwitch from "../../components/ToggleSwitch.vue";

const { config, loaded } = useConfig();
const c = config as any;

function setNum(key: "brightness" | "dimPercent" | "idlePercent" | "idleMinutes", v: string, lo: number, hi: number) {
  const n = Math.round(Number(v));
  if (Number.isFinite(n)) c.screen[key] = Math.min(hi, Math.max(lo, n));
}
</script>

<template>
  <LoadingState v-if="!loaded" />
  <SectionCard v-else title="Touchscreen" subtitle="The Now Playing page for a screen attached to this device, at /screen.">
    <div class="frow">
      <div class="ftext">
        <div class="ftitle">Local screen page</div>
        <div class="fhelp">Serve <code>/screen</code> to the device itself. It is never reachable from the network: other computers get a 404.</div>
      </div>
      <ToggleSwitch :on="c.screen.enabled" label="Local screen page" @toggle="c.screen.enabled = !c.screen.enabled" />
    </div>

    <div class="block">
      <div class="flabel">Theme</div>
      <div class="seg" role="radiogroup" aria-label="Screen theme">
        <button type="button" role="radio" class="segb" :class="{ on: c.screen.theme === 'dark' }" :aria-checked="c.screen.theme === 'dark'" @click="c.screen.theme = 'dark'">Dark</button>
        <button type="button" role="radio" class="segb" :class="{ on: c.screen.theme === 'light' }" :aria-checked="c.screen.theme === 'light'" @click="c.screen.theme = 'light'">Light</button>
      </div>
    </div>

    <div class="block grid">
      <div>
        <label class="flabel" for="scr-bright">Brightness (%)</label>
        <input id="scr-bright" class="field" type="number" min="5" max="100" :value="c.screen.brightness" @input="setNum('brightness', ($event.target as HTMLInputElement).value, 5, 100)" />
      </div>
      <div>
        <label class="flabel" for="scr-dim">Dimmed while playing (% of brightness)</label>
        <input id="scr-dim" class="field" type="number" min="5" max="100" :value="c.screen.dimPercent" @input="setNum('dimPercent', ($event.target as HTMLInputElement).value, 5, 100)" />
      </div>
      <div>
        <label class="flabel" for="scr-idle">Idle, paused (% of brightness)</label>
        <input id="scr-idle" class="field" type="number" min="5" max="100" :value="c.screen.idlePercent" @input="setNum('idlePercent', ($event.target as HTMLInputElement).value, 5, 100)" />
      </div>
      <div>
        <label class="flabel" for="scr-mins">Dim after (minutes)</label>
        <input id="scr-mins" class="field" type="number" min="1" max="120" :value="c.screen.idleMinutes" @input="setNum('idleMinutes', ($event.target as HTMLInputElement).value, 1, 120)" />
      </div>
    </div>
    <div class="hint">The screen returns to full brightness on a touch, a track change or when playback starts, and never switches off. The audio output level (a cut before the DAC) is set per output under Audio Outputs.</div>
  </SectionCard>
</template>

<style scoped>
.frow { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-bottom: 14px; }
.ftext { max-width: 60ch; }
.ftitle { font-size: 14px; font-weight: 600; }
.fhelp { font-size: 12.5px; color: var(--dim); margin-top: 3px; }
.block { padding: 16px 0 4px; border-top: 1px solid var(--line); }
.hint { font-size: 12px; color: var(--faint); margin-top: 10px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
.seg { display: inline-flex; border: 1px solid var(--line2); border-radius: 10px; overflow: hidden; }
.segb { padding: 8px 18px; border: 0; background: var(--sub); color: var(--dim); font: 600 13px var(--sans); cursor: pointer; }
.segb.on { background: var(--ind-s); color: var(--link); }
</style>
