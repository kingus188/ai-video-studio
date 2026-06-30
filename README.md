# Agnes Video Studio

Agnes Video Studio is a desktop app for AI video generation and creative asset workflows. It provides a focused text-to-video workspace where users can write prompts, tune render settings, save provider configuration, submit generation jobs, and preview the returned video.

The app is built with a Vite + React renderer and a Tauri/Rust desktop shell. The React UI owns the studio workflow, while Rust owns local configuration storage and the Agnes-compatible API boundary.

## Features

- Native desktop window powered by Tauri.
- Text-to-video prompt workspace with preview-first layout.
- Provider settings for API key, base URL, and model name.
- Agnes-compatible task creation through `/v1/videos`.
- Result polling through `/agnesapi?video_id=...`.
- Generated video preview inside the app.
- Custom app icon and in-app brand logo.

## Tech Stack

- React 19
- Vite
- TypeScript
- Tailwind CSS
- Tauri 2
- Rust

## Project Structure

```text
src/              React renderer source
src/assets/       Renderer image assets
src-tauri/        Tauri desktop package
src-tauri/src/    Tauri commands and Agnes API boundary
src-tauri/icons/  Desktop app icon assets
```

## Default Provider

- Base URL: `https://apihub.agnes-ai.com`
- Model: `agnes-video-v2.0`
- Frames: `121`
- FPS: `24`
- Size: `1152x768`

## Install

```bash
npm install
```

## Run

```bash
npm run dev
```

This starts the Vite dev server through Tauri's `beforeDevCommand`, then opens the desktop app.

## Build

```bash
npm run build
```

Tauri runs `npm run build:vite`, reads the static renderer output from `dist/`, and builds the desktop bundle.

## Validate

```bash
npm run typecheck
npm run build
```

## Configuration Storage

Clicking `保存配置` writes settings to:

```text
~/Library/Application Support/agnes-video-studio/config.json
```

The API key is stored as local plaintext in that file. Do not commit it, share it, or reuse a test key after exposing it.
