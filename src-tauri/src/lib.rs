//! Tauri command boundary for Agnes Video Studio.
//!
//! This module owns the desktop command surface exposed to the Next renderer.
//! Agnes network calls and local provider storage stay delegated to `agnes.rs`.

mod agnes;
mod runs;

use agnes::{GenerateVideoInput, ProviderConfig, VideoGenerationResult};
use runs::VideoRunRecord;

/// Loads saved provider settings for the renderer during startup.
#[tauri::command]
fn load_provider_config() -> Result<ProviderConfig, String> {
    agnes::load_config().map_err(|error| error.to_string())
}

/// Persists user-edited provider settings and echoes the saved config.
#[tauri::command]
fn save_provider_config(config: ProviderConfig) -> Result<ProviderConfig, String> {
    agnes::save_config(&config)
        .map(|()| config)
        .map_err(|error| error.to_string())
}

/// Creates an Agnes video task and waits for a final generation result.
#[tauri::command]
async fn generate_agnes_video(input: GenerateVideoInput) -> Result<VideoGenerationResult, String> {
    tauri::async_runtime::spawn_blocking(move || agnes::generate_video(input))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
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
    .map_err(|error| error.to_string())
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
