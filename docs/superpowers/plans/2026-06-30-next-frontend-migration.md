# Tauri Next Frontend Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert Agnes Video Studio into a standard Tauri v2 app with a Next.js renderer.

**Architecture:** The top-level `src/` directory owns the Next renderer. `src-tauri/` owns Tauri config, Rust commands, and the Agnes API boundary. The renderer uses `@tauri-apps/api/core.invoke` instead of Wry globals.

**Tech Stack:** Tauri v2, Rust 2024, Next.js, React, TypeScript, static export.

---

## File Structure

- `package.json`: Tauri and Next scripts/dependencies.
- `src/`: Next renderer source.
- `src-tauri/tauri.conf.json`: app window, dev URL, and frontend distribution.
- `src-tauri/src/lib.rs`: Tauri commands.
- `src-tauri/src/main.rs`: Tauri binary entry point.
- `src-tauri/src/agnes.rs`: Agnes API and config storage boundary.

## Tasks

- [x] Move Rust into `src-tauri/` and keep Next at the top-level `src/`.
- [x] Replace Wry IPC with Tauri commands.
- [x] Update the React renderer to call Tauri commands.
- [x] Remove obsolete `src/ui.html` and Wry entry point.
- [x] Update README and ignore generated Tauri/Next artifacts.
- [ ] Install frontend dependencies.
- [ ] Run Next, TypeScript, Cargo formatting, tests, and checks.
