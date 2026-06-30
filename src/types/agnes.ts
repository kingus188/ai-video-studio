/**
 * Browser-side Agnes contracts shared by the React UI and Tauri command adapter.
 *
 * Rust remains the source of truth for API calls and persistence; these types
 * mirror the JSON shape that the desktop command boundary accepts and emits.
 */

/** User-editable provider settings persisted by the Rust desktop host. */
export interface ProviderConfig {
  api_key: string;
  base_url: string;
  model: string;
}

/** Form payload sent to Rust before it creates an Agnes video task. */
export interface GenerateVideoInput {
  config: ProviderConfig;
  prompt: string;
  width: number;
  height: number;
  num_frames: number;
  frame_rate: number;
  negative_prompt: string;
}

/** Final video metadata returned by the Rust polling boundary. */
export interface VideoGenerationResult {
  status: string;
  video_id: string;
  task_id: string;
  size?: string | null;
  seconds?: string | null;
  video_url?: string | null;
}

/** Status-only event payload emitted while Rust works in the background. */
export interface StatusPayload {
  message: string;
}
