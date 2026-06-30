//! SQLite persistence boundary for Agnes video generation runs.
//!
//! This module owns database path resolution, schema creation, lifecycle writes,
//! and history reads. Callers pass already-validated generation data; API keys
//! and authorization material must never cross into this persistence layer.

use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result};
use rusqlite::{Connection, params};
use serde::Serialize;

const RUN_ERROR_SUMMARY_LIMIT: usize = 1_000;

/// User-visible lifecycle state stored for a video generation run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub enum VideoRunStatus {
    Running,
    Completed,
    Failed,
}

impl VideoRunStatus {
    /// Returns the stable SQLite status string shared with the renderer.
    fn as_str(&self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
        }
    }
}

/// Validated generation data copied into history when a run starts.
#[derive(Debug, Clone)]
pub struct NewVideoRun {
    pub prompt: String,
    pub negative_prompt: String,
    pub model: String,
    pub base_url: String,
    pub width: u32,
    pub height: u32,
    pub num_frames: u32,
    pub frame_rate: u32,
}

/// Display record returned to the renderer through the Tauri command boundary.
#[derive(Debug, Clone, Serialize)]
pub struct VideoRunRecord {
    pub run_uid: String,
    pub status: String,
    pub prompt: String,
    pub negative_prompt: String,
    pub model: String,
    pub base_url: String,
    pub width: u32,
    pub height: u32,
    pub num_frames: u32,
    pub frame_rate: u32,
    pub task_id: Option<String>,
    pub video_id: Option<String>,
    pub video_url: Option<String>,
    pub error_message: Option<String>,
    pub created_at: String,
    pub started_at: String,
    pub completed_at: Option<String>,
    pub updated_at: String,
}

/// Opens and mutates the SQLite database that stores local run history.
pub struct RunStore {
    connection: Connection,
}

impl RunStore {
    /// Opens the default app-support database used by the desktop app.
    pub fn open_default() -> Result<Self> {
        Self::open_at(&database_path()?)
    }

    /// Opens a run-history database at a caller-provided path.
    pub fn open_at(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).with_context(|| {
                format!(
                    "Failed to create run history directory {}",
                    parent.display()
                )
            })?;
        }

        let connection = Connection::open(path)
            .with_context(|| format!("Failed to open run history database {}", path.display()))?;
        connection
            .execute_batch("PRAGMA foreign_keys = ON;")
            .context("Failed to enable SQLite foreign key checks")?;
        Ok(Self { connection })
    }

    /// Creates the run-history schema if it is missing.
    pub fn initialize_schema(&self) -> Result<()> {
        self.connection
            .execute_batch(
                r#"
                CREATE TABLE IF NOT EXISTS video_runs (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  run_uid TEXT NOT NULL UNIQUE,
                  status TEXT NOT NULL,
                  prompt TEXT NOT NULL,
                  negative_prompt TEXT NOT NULL DEFAULT '',
                  model TEXT NOT NULL,
                  base_url TEXT NOT NULL,
                  width INTEGER NOT NULL,
                  height INTEGER NOT NULL,
                  num_frames INTEGER NOT NULL,
                  frame_rate INTEGER NOT NULL,
                  task_id TEXT,
                  video_id TEXT,
                  video_url TEXT,
                  error_message TEXT,
                  created_at TEXT NOT NULL,
                  started_at TEXT NOT NULL,
                  completed_at TEXT,
                  updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS run_events (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  run_uid TEXT NOT NULL,
                  event_type TEXT NOT NULL,
                  message TEXT NOT NULL,
                  created_at TEXT NOT NULL,
                  FOREIGN KEY (run_uid) REFERENCES video_runs(run_uid)
                );
                "#,
            )
            .context("Failed to initialize run history schema")
    }

    /// Inserts a newly started run and returns its stable local identifier.
    pub fn insert_running(&self, input: &NewVideoRun) -> Result<String> {
        let run_uid = generate_run_uid();
        self.connection
            .execute(
                r#"
                INSERT INTO video_runs (
                  run_uid,
                  status,
                  prompt,
                  negative_prompt,
                  model,
                  base_url,
                  width,
                  height,
                  num_frames,
                  frame_rate,
                  created_at,
                  started_at,
                  updated_at
                )
                VALUES (
                  ?1,
                  ?2,
                  ?3,
                  ?4,
                  ?5,
                  ?6,
                  ?7,
                  ?8,
                  ?9,
                  ?10,
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                )
                "#,
                params![
                    run_uid,
                    VideoRunStatus::Running.as_str(),
                    input.prompt.trim(),
                    input.negative_prompt.trim(),
                    input.model.trim(),
                    input.base_url.trim(),
                    input.width,
                    input.height,
                    input.num_frames,
                    input.frame_rate,
                ],
            )
            .context("Failed to insert running video run")?;
        self.record_event(&run_uid, "created", "Run created")?;
        Ok(run_uid)
    }

    /// Records provider task identifiers after Agnes accepts a task.
    pub fn mark_submitted(&self, run_uid: &str, task_id: &str, video_id: &str) -> Result<()> {
        self.connection
            .execute(
                r#"
                UPDATE video_runs
                SET task_id = ?2,
                    video_id = ?3,
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                WHERE run_uid = ?1
                "#,
                params![run_uid, task_id.trim(), video_id.trim()],
            )
            .context("Failed to mark video run as submitted")?;
        self.record_event(run_uid, "submitted", "Provider accepted the task")
    }

    /// Marks a run as completed and stores the previewable result URL.
    pub fn mark_completed(&self, run_uid: &str, video_url: &str) -> Result<()> {
        self.connection
            .execute(
                r#"
                UPDATE video_runs
                SET status = ?2,
                    video_url = ?3,
                    completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                WHERE run_uid = ?1
                "#,
                params![
                    run_uid,
                    VideoRunStatus::Completed.as_str(),
                    video_url.trim()
                ],
            )
            .context("Failed to mark video run as completed")?;
        self.record_event(run_uid, "completed", "Run completed")
    }

    /// Marks a run as failed with a bounded human-readable error summary.
    pub fn mark_failed(&self, run_uid: &str, error_message: &str) -> Result<()> {
        let summary = bounded_summary(error_message);
        self.connection
            .execute(
                r#"
                UPDATE video_runs
                SET status = ?2,
                    error_message = ?3,
                    completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                WHERE run_uid = ?1
                "#,
                params![run_uid, VideoRunStatus::Failed.as_str(), summary],
            )
            .context("Failed to mark video run as failed")?;
        self.record_event(run_uid, "failed", &bounded_summary(error_message))
    }

    /// Lists the newest run records first, bounded by the supplied limit.
    pub fn list_video_runs(&self, limit: u32) -> Result<Vec<VideoRunRecord>> {
        let bounded_limit = limit.clamp(1, 500);
        let mut statement = self
            .connection
            .prepare(
                r#"
                SELECT
                  run_uid,
                  status,
                  prompt,
                  negative_prompt,
                  model,
                  base_url,
                  width,
                  height,
                  num_frames,
                  frame_rate,
                  task_id,
                  video_id,
                  video_url,
                  error_message,
                  created_at,
                  started_at,
                  completed_at,
                  updated_at
                FROM video_runs
                ORDER BY datetime(created_at) DESC, id DESC
                LIMIT ?1
                "#,
            )
            .context("Failed to prepare video run listing")?;

        let records = statement
            .query_map([bounded_limit], |row| {
                Ok(VideoRunRecord {
                    run_uid: row.get(0)?,
                    status: row.get(1)?,
                    prompt: row.get(2)?,
                    negative_prompt: row.get(3)?,
                    model: row.get(4)?,
                    base_url: row.get(5)?,
                    width: row.get(6)?,
                    height: row.get(7)?,
                    num_frames: row.get(8)?,
                    frame_rate: row.get(9)?,
                    task_id: row.get(10)?,
                    video_id: row.get(11)?,
                    video_url: row.get(12)?,
                    error_message: row.get(13)?,
                    created_at: row.get(14)?,
                    started_at: row.get(15)?,
                    completed_at: row.get(16)?,
                    updated_at: row.get(17)?,
                })
            })
            .context("Failed to query video runs")?
            .collect::<rusqlite::Result<Vec<_>>>()
            .context("Failed to read video run records")?;

        Ok(records)
    }

    /// Appends a compact lifecycle event for future diagnostics and UI expansion.
    fn record_event(&self, run_uid: &str, event_type: &str, message: &str) -> Result<()> {
        self.connection
            .execute(
                r#"
                INSERT INTO run_events (run_uid, event_type, message, created_at)
                VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                "#,
                params![run_uid, event_type, bounded_summary(message)],
            )
            .context("Failed to record video run event")?;
        Ok(())
    }
}

/// Resolves the app-support database path used by the first SQLite history slice.
pub fn database_path() -> Result<PathBuf> {
    let data_root = dirs::data_dir().context("Cannot locate the user data directory")?;
    Ok(data_root.join("agnes-video-studio").join("runs.sqlite3"))
}

/// Creates a stable local identifier without storing provider credentials.
fn generate_run_uid() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("run-{}-{nanos}", std::process::id())
}

/// Keeps provider errors useful without storing unexpectedly large payloads.
fn bounded_summary(message: &str) -> String {
    message
        .trim()
        .chars()
        .take(RUN_ERROR_SUMMARY_LIMIT)
        .collect()
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        time::{SystemTime, UNIX_EPOCH},
    };

    use super::*;

    #[test]
    fn creates_video_run_and_event_tables() {
        let store = test_store("schema");

        store.initialize_schema().unwrap();

        assert_eq!(table_exists(&store.connection, "video_runs"), 1);
        assert_eq!(table_exists(&store.connection, "run_events"), 1);
    }

    #[test]
    fn records_running_submitted_and_completed_lifecycle() {
        let store = test_store("completed");
        store.initialize_schema().unwrap();

        let run_uid = store.insert_running(&sample_run()).unwrap();
        store
            .mark_submitted(&run_uid, "task-123", "video-456")
            .unwrap();
        store
            .mark_completed(&run_uid, "https://cdn.example/video.mp4")
            .unwrap();

        let records = store.list_video_runs(10).unwrap();

        assert_eq!(records.len(), 1);
        assert_eq!(records[0].run_uid, run_uid);
        assert_eq!(records[0].status, "completed");
        assert_eq!(records[0].task_id.as_deref(), Some("task-123"));
        assert_eq!(records[0].video_id.as_deref(), Some("video-456"));
        assert_eq!(
            records[0].video_url.as_deref(),
            Some("https://cdn.example/video.mp4")
        );
        assert!(records[0].completed_at.is_some());
    }

    #[test]
    fn failed_update_preserves_bounded_error_summary() {
        let store = test_store("failed");
        store.initialize_schema().unwrap();
        let run_uid = store.insert_running(&sample_run()).unwrap();

        store.mark_failed(&run_uid, &"x".repeat(2_200)).unwrap();

        let records = store.list_video_runs(10).unwrap();

        assert_eq!(records[0].status, "failed");
        assert_eq!(records[0].error_message.as_ref().unwrap().len(), 1_000);
        assert!(records[0].completed_at.is_some());
    }

    #[test]
    fn reopened_database_lists_existing_run() {
        let path = test_database_path("reopen");
        let store = RunStore::open_at(&path).unwrap();
        store.initialize_schema().unwrap();
        let run_uid = store.insert_running(&sample_run()).unwrap();
        store
            .mark_completed(&run_uid, "https://cdn.example/reopened.mp4")
            .unwrap();
        drop(store);

        let reopened = RunStore::open_at(&path).unwrap();
        reopened.initialize_schema().unwrap();
        let records = reopened.list_video_runs(10).unwrap();

        assert_eq!(records.len(), 1);
        assert_eq!(records[0].run_uid, run_uid);
        assert_eq!(
            records[0].video_url.as_deref(),
            Some("https://cdn.example/reopened.mp4")
        );
    }

    fn test_store(name: &str) -> RunStore {
        let path = test_database_path(name);
        let _ = fs::remove_file(&path);
        RunStore::open_at(&path).unwrap()
    }

    fn test_database_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "agnes-video-studio-{name}-{}.sqlite3",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    fn sample_run() -> NewVideoRun {
        NewVideoRun {
            prompt: "A red paper boat floating on a lake".to_string(),
            negative_prompt: "low quality".to_string(),
            model: "agnes-video-v2.0".to_string(),
            base_url: "https://apihub.agnes-ai.com".to_string(),
            width: 1152,
            height: 768,
            num_frames: 121,
            frame_rate: 24,
        }
    }

    fn table_exists(connection: &Connection, table_name: &str) -> i64 {
        connection
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                [table_name],
                |row| row.get(0),
            )
            .unwrap()
    }
}
