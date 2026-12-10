// Backlight levels for the local touchscreen (/screen). Framework-free so selftest can run it
// in Node and the page bundles the same code. The user sets one base brightness; the dimmed
// (playing, untouched) and idle (paused/stopped) levels are percentages of that base.

// The floor keeps the only control surface visible: 0 would black out the screen with no
// way to see the controls that undo it.
export const MIN_BACKLIGHT_PERCENT = 3;

// level: "active" | "dim" | "idle". Returns the backlight percent (MIN..100) to apply.
export function effectivePercent(base, level, dimPercent, idlePercent) {
  const factor = level === "active" ? 100 : level === "dim" ? dimPercent : idlePercent;
  const pct = Math.round((Number(base) * Number(factor)) / 100);
  return Math.min(100, Math.max(MIN_BACKLIGHT_PERCENT, Number.isFinite(pct) ? pct : 100));
}

// What the screen should be doing right now. `lastActivityMs` is the last touch, track change
// or play press; lyrics being shown holds full brightness (dimming would make them unreadable).
export function screenLevel({ playing, lyricsOpen, nowMs, lastActivityMs, idleMs }) {
  if (lyricsOpen) return "active";
  if (nowMs - lastActivityMs < idleMs) return "active";
  return playing ? "dim" : "idle";
}
