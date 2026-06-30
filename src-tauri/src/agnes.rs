//! Agnes Video API boundary and local configuration storage.
//!
//! This module owns the only network-facing code in the app. The desktop UI sends
//! plain commands to Rust, and Rust normalizes configuration, creates video tasks,
//! polls task status, and persists user-controlled provider settings.

use std::{
    fs,
    path::PathBuf,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, anyhow};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::runs::{NewVideoRun, RunStore};

const DEFAULT_BASE_URL: &str = "https://apihub.agnes-ai.com";
const DEFAULT_MODEL: &str = "agnes-video-v2.0";
const POLL_INTERVAL: Duration = Duration::from_secs(5);
const POLL_TIMEOUT: Duration = Duration::from_secs(8 * 60);

/// User-editable provider settings used for Agnes-compatible video generation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderConfig {
    pub api_key: String,
    pub base_url: String,
    pub model: String,
}

impl Default for ProviderConfig {
    fn default() -> Self {
        Self {
            api_key: String::new(),
            base_url: DEFAULT_BASE_URL.to_string(),
            model: DEFAULT_MODEL.to_string(),
        }
    }
}

/// Video parameters collected from the desktop form before task creation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerateVideoInput {
    pub config: ProviderConfig,
    pub prompt: String,
    pub width: u32,
    pub height: u32,
    pub num_frames: u32,
    pub frame_rate: u32,
    pub negative_prompt: String,
}

/// Final output returned to the UI after Agnes completes or fails a task.
#[derive(Debug, Clone, Serialize)]
pub struct VideoGenerationResult {
    pub status: String,
    pub video_id: String,
    pub task_id: String,
    pub size: Option<String>,
    pub seconds: Option<String>,
    pub video_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CreateVideoResponse {
    #[serde(default)]
    id: String,
    #[serde(default)]
    task_id: String,
    #[serde(default)]
    video_id: String,
    #[serde(default)]
    size: Option<String>,
    #[serde(default)]
    seconds: Option<String>,
}

impl CreateVideoResponse {
    /// Returns the provider video id field used by the polling endpoint.
    fn video_identifier(&self) -> String {
        if self.video_id.trim().is_empty() {
            self.id.clone()
        } else {
            self.video_id.clone()
        }
    }
}

#[derive(Debug, Deserialize)]
struct RetrieveVideoResponse {
    #[serde(default)]
    id: String,
    #[serde(default)]
    video_id: Option<String>,
    #[serde(default)]
    task_id: Option<String>,
    #[serde(default)]
    status: String,
    #[serde(default)]
    progress: Option<u32>,
    #[serde(default)]
    error: Option<Value>,
    #[serde(default)]
    size: Option<String>,
    #[serde(default)]
    seconds: Option<String>,
    #[serde(default)]
    remixed_from_video_id: Option<String>,
}

/// Returns the config file path used by the desktop app.
pub fn config_path() -> Result<PathBuf> {
    let config_root = dirs::config_dir().context("Cannot locate the user config directory")?;
    Ok(config_root.join("agnes-video-studio").join("config.json"))
}

/// Loads provider settings from disk, falling back to safe defaults when no file exists.
pub fn load_config() -> Result<ProviderConfig> {
    let path = config_path()?;
    if !path.exists() {
        return Ok(ProviderConfig::default());
    }

    let text = fs::read_to_string(&path)
        .with_context(|| format!("Failed to read config file {}", path.display()))?;
    serde_json::from_str(&text)
        .with_context(|| format!("Failed to parse config file {}", path.display()))
}

/// Persists provider settings to the user's app config directory.
pub fn save_config(config: &ProviderConfig) -> Result<()> {
    let path = config_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .with_context(|| format!("Failed to create config directory {}", parent.display()))?;
    }

    let text = serde_json::to_string_pretty(config).context("Failed to serialize config")?;
    fs::write(&path, text).with_context(|| format!("Failed to write config {}", path.display()))
}

/// Creates an Agnes video task and polls until a final state is reached.
pub fn generate_video<F>(input: GenerateVideoInput, report_status: F) -> Result<VideoGenerationResult>
where
    F: Fn(&str),
{
    validate_input(&input)?;
    report_status("正在创建 Agnes 视频任务");

    let run_store = RunStore::open_default()?;
    run_store.initialize_schema()?;
    let run_uid = run_store.insert_running(&NewVideoRun::from(&input))?;

    let result = generate_video_with_history(&input, &run_store, &run_uid, &report_status);
    if let Err(error) = &result {
        run_store
            .mark_failed(&run_uid, &error.to_string())
            .context("Failed to persist failed video run")?;
    }

    result
}

/// Runs the provider task lifecycle after history has recorded the started run.
fn generate_video_with_history(
    input: &GenerateVideoInput,
    run_store: &RunStore,
    run_uid: &str,
    report_status: &impl Fn(&str),
) -> Result<VideoGenerationResult> {
    let client = Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .context("Failed to build HTTP client")?;

    let task = create_video_task(&client, input)?;
    run_store.mark_submitted(run_uid, &task.task_id, &task.video_identifier())?;
    report_status("Agnes 已接受任务，正在等待生成结果");

    let result = poll_video_result(&client, &input.config, task, report_status)?;
    run_store.mark_completed(run_uid, result.video_url.as_deref().unwrap_or(""))?;

    Ok(result)
}

/// Validates user-controlled request data before any network call is made.
fn validate_input(input: &GenerateVideoInput) -> Result<()> {
    if input.config.api_key.trim().is_empty() {
        return Err(anyhow!("API key is required"));
    }
    if input.config.base_url.trim().is_empty() {
        return Err(anyhow!("API base URL is required"));
    }
    if input.config.model.trim().is_empty() {
        return Err(anyhow!("Model name is required"));
    }
    if input.prompt.trim().is_empty() {
        return Err(anyhow!("Prompt is required"));
    }
    if input.num_frames == 0 || input.num_frames > 441 || (input.num_frames - 1) % 8 != 0 {
        return Err(anyhow!(
            "num_frames must be <= 441 and follow the 8n + 1 rule"
        ));
    }
    if !(1..=60).contains(&input.frame_rate) {
        return Err(anyhow!("frame_rate must be in the 1-60 range"));
    }
    Ok(())
}

/// Sends the task creation request to the Agnes-compatible video endpoint.
fn create_video_task(client: &Client, input: &GenerateVideoInput) -> Result<CreateVideoResponse> {
    let endpoint = format!("{}/v1/videos", normalized_base_url(&input.config.base_url));
    let mut body = serde_json::json!({
        "model": input.config.model.trim(),
        "prompt": input.prompt.trim(),
        "height": input.height,
        "width": input.width,
        "num_frames": input.num_frames,
        "frame_rate": input.frame_rate,
    });

    if !input.negative_prompt.trim().is_empty() {
        body["negative_prompt"] = Value::String(input.negative_prompt.trim().to_string());
    }

    let response = client
        .post(endpoint)
        .bearer_auth(input.config.api_key.trim())
        .json(&body)
        .send()
        .context("Failed to create Agnes video task")?;

    parse_response(response, "create video task")
}

/// Polls the recommended Agnes result endpoint until completion, failure, or timeout.
fn poll_video_result(
    client: &Client,
    config: &ProviderConfig,
    task: CreateVideoResponse,
    report_status: &impl Fn(&str),
) -> Result<VideoGenerationResult> {
    let video_id = task.video_identifier();
    if video_id.trim().is_empty() {
        return Err(anyhow!("Agnes response did not include a video_id"));
    }

    let started = Instant::now();
    loop {
        if started.elapsed() > POLL_TIMEOUT {
            return Err(anyhow!("Timed out while waiting for video generation"));
        }

        let response = client
            .get(format!(
                "{}/agnesapi",
                normalized_base_url(&config.base_url)
            ))
            .bearer_auth(config.api_key.trim())
            .query(&[("video_id", video_id.as_str())])
            .send()
            .context("Failed to retrieve Agnes video result")?;
        let result: RetrieveVideoResponse = parse_response(response, "retrieve video result")?;

        match result.status.as_str() {
            "completed" => {
                return Ok(VideoGenerationResult {
                    status: result.status,
                    video_id: result.video_id.unwrap_or(result.id),
                    task_id: result.task_id.unwrap_or(task.task_id),
                    size: result.size.or(task.size),
                    seconds: result.seconds.or(task.seconds),
                    video_url: result.remixed_from_video_id,
                });
            }
            "failed" | "error" | "cancelled" => {
                return Err(anyhow!(
                    "Video task ended with status {}: {}",
                    result.status,
                    result
                        .error
                        .map(|error| error.to_string())
                        .unwrap_or_else(|| "no error details".to_string())
                ));
            }
            _ => {
                let progress = result.progress.unwrap_or(0);
                report_status(&format!("Agnes 视频生成中：{}（{}%）", result.status, progress));
                eprintln!("Agnes video status: {} ({}%)", result.status, progress);
                std::thread::sleep(POLL_INTERVAL);
            }
        }
    }
}

/// Parses API responses and preserves non-2xx response bodies for troubleshooting.
fn parse_response<T: for<'de> Deserialize<'de>>(
    response: reqwest::blocking::Response,
    action: &str,
) -> Result<T> {
    let status = response.status();
    let text = response
        .text()
        .with_context(|| format!("Failed to read {} response", action))?;

    if !status.is_success() {
        return Err(anyhow!("Failed to {}: HTTP {} {}", action, status, text));
    }

    serde_json::from_str(&text)
        .with_context(|| format!("Failed to parse {} response: {}", action, text))
}

/// Removes trailing slashes so endpoint construction stays predictable.
fn normalized_base_url(url: &str) -> String {
    url.trim().trim_end_matches('/').to_string()
}

impl From<&GenerateVideoInput> for NewVideoRun {
    /// Copies safe, displayable generation metadata into the run-history shape.
    fn from(input: &GenerateVideoInput) -> Self {
        Self {
            prompt: input.prompt.trim().to_string(),
            negative_prompt: input.negative_prompt.trim().to_string(),
            model: input.config.model.trim().to_string(),
            base_url: normalized_base_url(&input.config.base_url),
            width: input.width,
            height: input.height,
            num_frames: input.num_frames,
            frame_rate: input.frame_rate,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_config_targets_agnes_video_gateway() {
        let config = ProviderConfig::default();

        assert_eq!(config.base_url, DEFAULT_BASE_URL);
        assert_eq!(config.model, DEFAULT_MODEL);
        assert!(config.api_key.is_empty());
    }

    #[test]
    fn validation_rejects_invalid_frame_rule() {
        let mut input = valid_input();
        input.num_frames = 122;

        let error = validate_input(&input).unwrap_err().to_string();

        assert!(error.contains("8n + 1"));
    }

    #[test]
    fn validation_accepts_minimum_working_request() {
        let input = valid_input();

        validate_input(&input).unwrap();
    }

    fn valid_input() -> GenerateVideoInput {
        GenerateVideoInput {
            config: ProviderConfig {
                api_key: "test-key".to_string(),
                ..ProviderConfig::default()
            },
            prompt: "A quiet lake at sunrise".to_string(),
            width: 1152,
            height: 768,
            num_frames: 121,
            frame_rate: 24,
            negative_prompt: String::new(),
        }
    }
}
