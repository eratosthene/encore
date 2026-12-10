export const AIRPLAY_NODE = "airpipe";

// The AirPlay output follows the AirPlay card's speakers in the (unsaved) draft: on with
// the first speaker, off with the last. Mutates `outputs`; returns whether it changed.
export function syncAirplayOutput(outputs: string[], activeCount: number): boolean {
  const i = outputs.indexOf(AIRPLAY_NODE);
  if (activeCount > 0 && i < 0) { outputs.push(AIRPLAY_NODE); return true; }
  if (activeCount === 0 && i >= 0) { outputs.splice(i, 1); return true; }
  return false;
}
