/**
 * Tauri command adapter for the Agnes desktop renderer.
 *
 * React components call this module instead of importing Tauri directly. The
 * adapter keeps command names and payload shapes in one narrow boundary.
 */

import { invoke } from "@tauri-apps/api/core";
import type { GenerateVideoInput, ProviderConfig, VideoGenerationResult } from "@/types/agnes";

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
