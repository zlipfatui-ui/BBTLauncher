//! Heavy file work for the launcher's Electron main process: hashing and downloading pack files.
//! TypeScript keeps every policy and path check; this crate only receives already-checked paths.

use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use napi::bindgen_prelude::*;
use napi::threadsafe_function::{ErrorStrategy, ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi::{Env, Task};
use napi_derive::napi;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::time::timeout;

const READ_CHUNK: usize = 1 << 20;

fn hash_file(path: &str) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; READ_CHUNK];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:X}", hasher.finalize()))
}

/// One file at a time on one background thread: on a hard disk, parallel reads measured 40-50% slower
/// (cold Northvale 9.2-9.8 s vs 6.5 s), and on a SATA SSD only 10-15% faster.
fn hash_all(paths: &[String]) -> std::result::Result<Vec<String>, String> {
    paths
        .iter()
        .map(|path| hash_file(path).map_err(|error| format!("Failed to hash {path}: {error}")))
        .collect()
}

pub struct HashFiles {
    paths: Vec<String>,
}

impl Task for HashFiles {
    type Output = Vec<String>;
    type JsValue = Vec<String>;

    fn compute(&mut self) -> Result<Self::Output> {
        hash_all(&self.paths).map_err(Error::from_reason)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

/// Uppercase SHA-256 of each file, computed off the JavaScript thread.
#[napi]
pub fn hash_files(paths: Vec<String>) -> AsyncTask<HashFiles> {
    AsyncTask::new(HashFiles { paths })
}

#[napi(object)]
pub struct DownloadJob {
    pub url: String,
    pub temp_path: String,
    pub destination: String,
    pub size: f64,
    pub sha256: String,
    /// Manifest path, used in progress and error messages.
    pub label: String,
}

#[napi(object)]
pub struct DownloadOptions {
    pub concurrency: u32,
    pub stall_ms: u32,
    pub attempts: u32,
    pub retry_delay_ms: u32,
}

#[napi(object)]
pub struct DownloadProgress {
    pub file: String,
    pub downloaded_bytes: f64,
}

const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

struct Failure {
    message: String,
    retryable: bool,
}

impl Failure {
    fn retry(message: String) -> Self {
        Failure { message, retryable: true }
    }
}

struct Downloads {
    jobs: Vec<DownloadJob>,
    next: AtomicUsize,
    stop: AtomicBool,
    error: Mutex<Option<String>>,
    downloaded: AtomicU64,
    last_report: Mutex<Option<Instant>>,
    on_progress: ThreadsafeFunction<DownloadProgress, ErrorStrategy::Fatal>,
    client: reqwest::Client,
    stall: Duration,
    attempts: u32,
    retry_delay: Duration,
}

impl Downloads {
    fn report(&self, file: &str) {
        let mut last = self.last_report.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if last.is_some_and(|at| at.elapsed() < PROGRESS_INTERVAL) {
            return;
        }
        *last = Some(Instant::now());
        let downloaded_bytes = self.downloaded.load(Ordering::Relaxed) as f64;
        self.on_progress.call(
            DownloadProgress { file: file.to_string(), downloaded_bytes },
            ThreadsafeFunctionCallMode::NonBlocking,
        );
    }

    /// One attempt: stream to the temp file while hashing, then check size and hash.
    async fn fetch_once(&self, job: &DownloadJob, attempt_bytes: &mut u64) -> std::result::Result<(), Failure> {
        let stalled = || Failure::retry(format!("Download stalled: {}", job.label));
        let failed = |error: &dyn std::fmt::Display| Failure::retry(format!("Failed to download {}: {error}", job.label));
        if let Some(parent) = Path::new(&job.temp_path).parent() {
            tokio::fs::create_dir_all(parent).await.map_err(|e| failed(&e))?;
        }
        let mut response = timeout(self.stall, self.client.get(&job.url).send())
            .await
            .map_err(|_| stalled())?
            .map_err(|e| failed(&e))?;
        let status = response.status();
        if !status.is_success() {
            return Err(Failure {
                message: format!("Failed to download {}: HTTP {}", job.label, status.as_u16()),
                // A missing or forbidden file will not fix itself.
                retryable: !status.is_client_error(),
            });
        }
        let mut file = tokio::fs::File::create(&job.temp_path).await.map_err(|e| failed(&e))?;
        let mut hasher = Sha256::new();
        while let Some(chunk) = timeout(self.stall, response.chunk()).await.map_err(|_| stalled())?.map_err(|e| failed(&e))? {
            hasher.update(&chunk);
            file.write_all(&chunk).await.map_err(|e| failed(&e))?;
            *attempt_bytes += chunk.len() as u64;
            self.downloaded.fetch_add(chunk.len() as u64, Ordering::Relaxed);
            self.report(&job.label);
        }
        // Flushed and closed before the rename: Windows cannot rename a file that is still open.
        file.flush().await.map_err(|e| failed(&e))?;
        drop(file);
        if *attempt_bytes != job.size as u64 || format!("{:X}", hasher.finalize()) != job.sha256.to_uppercase() {
            return Err(Failure::retry(format!("Downloaded file failed SHA256 verification: {}", job.label)));
        }
        Ok(())
    }

    async fn download(&self, job: &DownloadJob) -> std::result::Result<(), String> {
        for attempt in 1..=self.attempts.max(1) {
            let mut attempt_bytes = 0;
            match self.fetch_once(job, &mut attempt_bytes).await {
                Ok(()) => return replace_destination(job),
                Err(failure) => {
                    self.downloaded.fetch_sub(attempt_bytes, Ordering::Relaxed);
                    let _ = tokio::fs::remove_file(&job.temp_path).await;
                    if attempt >= self.attempts || !failure.retryable {
                        return Err(failure.message);
                    }
                    tokio::time::sleep(self.retry_delay * attempt).await;
                }
            }
        }
        unreachable!("attempts is at least 1")
    }

    async fn work(self: Arc<Self>) {
        while !self.stop.load(Ordering::Relaxed) {
            let Some(job) = self.jobs.get(self.next.fetch_add(1, Ordering::Relaxed)) else { break };
            if let Err(message) = self.download(job).await {
                self.error.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get_or_insert(message);
                self.stop.store(true, Ordering::Relaxed);
            }
        }
    }
}

/// Same order as sync.ts: create the parent, remove the old file, move the verified temp file in.
fn replace_destination(job: &DownloadJob) -> std::result::Result<(), String> {
    let failed = |error: std::io::Error| format!("Failed to replace {}: {error}", job.label);
    if let Some(parent) = Path::new(&job.destination).parent() {
        std::fs::create_dir_all(parent).map_err(failed)?;
    }
    match std::fs::remove_file(&job.destination) {
        Err(error) if error.kind() != ErrorKind::NotFound => return Err(failed(error)),
        _ => {}
    }
    std::fs::rename(&job.temp_path, &job.destination).map_err(failed)
}

/// Downloads jobs several at a time. Finished files stay in place when a later one fails;
/// the first permanent failure stops new jobs and becomes the rejection.
#[napi(ts_args_type = "jobs: DownloadJob[], options: DownloadOptions, onProgress: (progress: DownloadProgress) => void")]
pub async fn download_files(
    jobs: Vec<DownloadJob>,
    options: DownloadOptions,
    on_progress: ThreadsafeFunction<DownloadProgress, ErrorStrategy::Fatal>,
) -> Result<()> {
    let stall = Duration::from_millis(options.stall_ms.into());
    let client = reqwest::Client::builder()
        .user_agent("bbt-launcher")
        .connect_timeout(stall)
        .build()
        .map_err(|error| Error::from_reason(error.to_string()))?;
    let workers = (options.concurrency.max(1) as usize).min(jobs.len());
    let downloads = Arc::new(Downloads {
        jobs,
        next: AtomicUsize::new(0),
        stop: AtomicBool::new(false),
        error: Mutex::new(None),
        downloaded: AtomicU64::new(0),
        last_report: Mutex::new(None),
        on_progress,
        client,
        stall,
        attempts: options.attempts.max(1),
        retry_delay: Duration::from_millis(options.retry_delay_ms.into()),
    });
    let handles: Vec<_> = (0..workers).map(|_| tokio::spawn(downloads.clone().work())).collect();
    for handle in handles {
        handle.await.map_err(|error| Error::from_reason(error.to_string()))?;
    }
    let failure = downloads.error.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take();
    match failure {
        Some(message) => Err(Error::from_reason(message)),
        None => Ok(()),
    }
}
