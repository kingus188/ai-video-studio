//! Tauri command boundary for Agnes Video Studio.
//!
//! This module owns the desktop command surface exposed to the Next renderer.
//! Agnes network calls and local provider storage stay delegated to `agnes.rs`.

mod agnes;
mod runs;

use anyhow::Error;
use agnes::{GenerateVideoInput, ProviderConfig, VideoGenerationResult};
use runs::VideoRunRecord;
use serde::Serialize;
use tauri::{Emitter, Window};

const GENERATION_STATUS_EVENT: &str = "agnes://status";

#[derive(Clone, Serialize)]
struct StatusPayload {
    message: String,
}

/// Loads saved provider settings for the renderer during startup.
#[tauri::command]
fn load_provider_config() -> Result<ProviderConfig, String> {
    agnes::load_config().map_err(format_error_chain)
}

/// Persists user-edited provider settings and echoes the saved config.
#[tauri::command]
fn save_provider_config(config: ProviderConfig) -> Result<ProviderConfig, String> {
    agnes::save_config(&config)
        .map(|()| config)
        .map_err(format_error_chain)
}

/// Creates an Agnes video task and waits for a final generation result.
#[tauri::command]
async fn generate_agnes_video(window: Window, input: GenerateVideoInput) -> Result<VideoGenerationResult, String> {
    let reporter = window.clone();

    tauri::async_runtime::spawn_blocking(move || {
        agnes::generate_video(input, |message| emit_generation_status(&reporter, message))
    })
        .await
        .map_err(|error| error.to_string())?
        .map_err(format_error_chain)
}

/// Lists persisted video generation runs for recent and full history views.
#[tauri::command]
async fn list_video_runs(limit: Option<u32>) -> Result<Vec<VideoRunRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = runs::RunStore::open_default()?;
        store.initialize_schema()?;
        store.list_video_runs(limit.unwrap_or(100))
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(format_error_chain)
}

/// Emits generation progress to the renderer without failing the provider request path.
fn emit_generation_status(window: &Window, message: &str) {
    let _ = window.emit(
        GENERATION_STATUS_EVENT,
        StatusPayload {
            message: message.to_string(),
        },
    );
}

/// Preserves the underlying provider or network cause when returning IPC errors.
fn format_error_chain(error: Error) -> String {
    error
        .chain()
        .map(|cause| cause.to_string())
        .collect::<Vec<_>>()
        .join(": ")
}

/// Builds and runs the Tauri application with the renderer command surface.
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            load_provider_config,
            save_provider_config,
            generate_agnes_video,
            list_video_runs
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Agnes Video Studio");
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::anyhow;

    #[test]
    fn error_chain_includes_context_and_root_cause() {
        let error = anyhow!("connection timed out").context("Failed to create Agnes video task");

        let message = format_error_chain(error);

        assert!(message.contains("Failed to create Agnes video task"));
        assert!(message.contains("connection timed out"));
    }
}
