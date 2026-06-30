# Tauri Next Frontend Migration Design

## Goal

Migrate Agnes Video Studio to the standard Tauri app structure with a Next.js renderer while keeping Rust as the owner of local configuration storage and Agnes API calls.

## Current State

The app started as a small Rust desktop program using `tao` and `wry`. The standard target structure is now a top-level Next app with Rust moved into `src-tauri/`.

## Chosen Approach

Use Tauri v2 with a top-level Next.js renderer. Tauri runs `npm run dev:next` during development, reads `http://localhost:3000`, and uses `out/` from `next build` for production bundles.

This keeps the final desktop app independent from a local Node server while using Tauri's standard `src-tauri/` configuration and command model.

## Architecture

- `src/` owns the Next renderer.
- `src/app/page.tsx` owns the single-screen video generation workflow.
- `src/app/globals.css` owns the migrated styling from the current HTML screen.
- `src/lib/desktop-ipc.ts` owns the Tauri command adapter in the browser.
- `src/types/agnes.ts` owns the shared browser-side command result shapes.
- `src-tauri/tauri.conf.json` owns Tauri app, window, dev server, and frontend distribution settings.
- `src-tauri/src/lib.rs` owns the Tauri command boundary.
- `src-tauri/src/agnes.rs` remains the only network and config-storage boundary.

## Command Contract

The renderer calls Rust through Tauri commands:

- `load_provider_config() -> ProviderConfig`
- `save_provider_config(config: ProviderConfig) -> ProviderConfig`
- `generate_agnes_video(input: GenerateVideoInput) -> VideoGenerationResult`

## Validation

- `npm install`
- `npm run build:next`
- `npm run typecheck`
- `cd src-tauri && cargo fmt --check`
- `cd src-tauri && cargo test`
- `cd src-tauri && cargo check`

The goal is complete only when the obsolete Wry entry point and `src/ui.html` are gone, the project follows Tauri's `src-tauri/` structure, and both the Next renderer and Tauri Rust package validate.
