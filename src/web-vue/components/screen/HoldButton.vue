<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";

// A press-and-hold confirmation for actions a stray touch must not trigger (power off, reboot).
// The fill grows while held; letting go early cancels.
const props = withDefaults(defineProps<{ holdMs?: number; disabled?: boolean }>(), { holdMs: 1500, disabled: false });
const emit = defineEmits<{ confirm: [] }>();

const holding = ref(false);
let timer: number | undefined;

function start(e: PointerEvent) {
  if (props.disabled) return;
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  holding.value = true;
  timer = window.setTimeout(() => {
    holding.value = false;
    emit("confirm");
  }, props.holdMs);
}
function cancel() {
  holding.value = false;
  clearTimeout(timer);
}
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <button
    type="button" class="hold" :class="{ on: holding }" :disabled="disabled"
    @pointerdown.prevent="start" @pointerup="cancel" @pointercancel="cancel" @pointerleave="cancel" @contextmenu.prevent
  >
    <span class="fill" :style="{ transitionDuration: holding ? `${holdMs}ms` : '120ms' }" aria-hidden="true"></span>
    <span class="body"><slot /></span>
  </button>
</template>

<style scoped>
.hold {
  position: relative; overflow: hidden; display: flex; align-items: center; justify-content: center;
  min-height: 72px; padding: 0 20px; border-radius: 16px; border: 1px solid var(--line2);
  background: var(--sub); color: var(--txt); font: 600 18px var(--sans); cursor: pointer; touch-action: none;
  user-select: none; -webkit-user-select: none;
}
.hold:disabled { opacity: .5; }
.fill {
  position: absolute; inset: 0 auto 0 0; width: 0; background: var(--bad-s); border-right: 2px solid var(--bad);
  transition-property: width; transition-timing-function: linear;
}
.hold.on .fill { width: 100%; }
.body { position: relative; display: flex; align-items: center; gap: 12px; }
</style>
