# Agnes Video Studio

Tauri desktop app for generating Agnes-compatible videos from a prompt. The UI is a Next.js static-export renderer, and Rust owns local settings plus all Agnes API calls.

## What It Does

- Opens a native desktop window through Tauri.
- Lets you configure API key, base URL, and model name.
- Submits text-to-video tasks to an Agnes-compatible `/v1/videos` endpoint.
- Polls `/agnesapi?video_id=...` until completion.
- Shows the generated video URL and an embedded video preview.

## Project Structure

```text
src/              Next.js renderer source
src-tauri/        Tauri Rust desktop package
src-tauri/src/    Tauri commands and Agnes API boundary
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

This starts the Next dev server through Tauri's `beforeDevCommand`, then opens the desktop app.

## Build

```bash
npm run build
```

Tauri runs `npm run build:next`, reads the static Next export from `out/`, and builds the desktop bundle.

## Validate

```bash
npm run build:next
npm run typecheck
cd src-tauri && cargo fmt --check
cd src-tauri && cargo test
cd src-tauri && cargo check
```

## Configuration Storage

Clicking `保存配置` writes settings to:

```text
~/Library/Application Support/agnes-video-studio/config.json
```

The API key is stored as local plaintext in that file. Do not commit it, share it, or reuse a test key after exposing it in chat.
