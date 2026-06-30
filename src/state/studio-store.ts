/**
 * TanStack Store state for creator-facing render controls.
 *
 * The store keeps UI settings separate from persisted provider configuration,
 * which remains owned by the Tauri command boundary.
 */

import { Store } from "@tanstack/react-store";

export const aspectRatios = [
  { label: "16:9", width: 1280, height: 720 },
  { label: "9:16", width: 720, height: 1280 },
  { label: "1:1", width: 1024, height: 1024 },
  { label: "4:3", width: 1152, height: 864 },
] as const;

export const durations = [3, 5, 8, 10] as const;
export const frameRates = [24, 25, 30, 60] as const;
export const qualities = ["标准", "高质量", "超高质量"] as const;

export interface StudioState {
  width: number;
  height: number;
  duration: number;
  frameRate: number;
  quality: (typeof qualities)[number];
  negativePrompt: string;
}

export const studioStore = new Store<StudioState>({
  width: 1280,
  height: 720,
  duration: 5,
  frameRate: 24,
  quality: "标准",
  negativePrompt: "",
});

/** Updates one render setting while preserving the rest of the studio state. */
export function updateStudioState(patch: Partial<StudioState>) {
  studioStore.setState((state) => ({ ...state, ...patch }));
}

/** Converts render duration and FPS to the frame count expected by Agnes. */
export function frameCount(state: StudioState) {
  return state.duration * state.frameRate + 1;
}

/** Returns the preset label for the current dimensions when one exists. */
export function aspectRatioLabel(state: StudioState) {
  return aspectRatios.find((ratio) => ratio.width === state.width && ratio.height === state.height)?.label ?? "自定义";
}
