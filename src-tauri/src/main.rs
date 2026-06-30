//! Binary entry point for the Tauri desktop app.
//!
//! The application logic lives in `lib.rs` so Tauri can reuse the same setup for
//! desktop builds and tests without duplicating command registration.

/** Starts the Tauri runtime for Agnes Video Studio. */
fn main() {
    agnes_video_studio_lib::run();
}
