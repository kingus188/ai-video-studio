// Build script for the Tauri desktop shell.
// Tauri reads `tauri.conf.json` here and emits platform-specific build metadata.

/** Runs the Tauri build integration for this desktop package. */
fn main() {
    tauri_build::build();
}
