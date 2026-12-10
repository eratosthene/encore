// Typed re-export of the framework-free backlight-level logic (src/web/screen-level.js).
// @ts-expect-error vanilla JS module bundled by Vite; outside the Vue TS project.
import * as level from "../../web/screen-level.js";

export type ScreenLevel = "active" | "dim" | "idle";

export const MIN_BACKLIGHT_PERCENT = level.MIN_BACKLIGHT_PERCENT as number;
export const effectivePercent = level.effectivePercent as (
  base: number,
  level: ScreenLevel,
  dimPercent: number,
  idlePercent: number,
) => number;
export const screenLevel = level.screenLevel as (s: {
  playing: boolean;
  lyricsOpen: boolean;
  nowMs: number;
  lastActivityMs: number;
  idleMs: number;
}) => ScreenLevel;
