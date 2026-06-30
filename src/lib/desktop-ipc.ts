/**
 * Tauri command adapter for the Agnes desktop renderer.
 *
 * React components call this module instead of importing Tauri directly. The
 * adapter keeps command names and payload shapes in one narrow boundary.
 */

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { GenerateVideoInput, ProviderConfig, StatusPayload, VideoGenerationResult, VideoRunRecord } from "@/types/agnes";

const GENERATION_STATUS_EVENT = "agnes://status";

/** Loads provider settings persisted by the Rust desktop command boundary. */
export function loadProviderConfig(): Promise<ProviderConfig> {
  return invoke<ProviderConfig>("load_provider_config");
}

/** Persists provider settings through the Rust desktop command boundary. */
export function saveProviderConfig(config: ProviderConfig): Promise<ProviderConfig> {
  return invoke<ProviderConfig>("save_provider_config", { config });
}

/** Starts generation through Rust and resolves when Agnes returns a final result. */
export function generateAgnesVideo(input: GenerateVideoInput): Promise<VideoGenerationResult> {
  return invoke<VideoGenerationResult>("generate_agnes_video", { input });
}

/** Listens to provider lifecycle updates emitted while Rust creates and polls a task. */
export function listenGenerationStatus(onStatus: (payload: StatusPayload) => void): Promise<() => void> {
  return listen<StatusPayload>(GENERATION_STATUS_EVENT, (event) => onStatus(event.payload));
}

/** Lists persisted generation runs through the Rust SQLite owner. */
export function listVideoRuns(limit?: number): Promise<VideoRunRecord[]> {
  return invoke<VideoRunRecord[]>("list_video_runs", { limit });
}
