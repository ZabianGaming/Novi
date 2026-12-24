#![windows_subsystem = "windows"]

use std::ffi::OsString;
use std::fs;
use std::io::{self, BufRead, BufReader};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::Sender,
    Arc,
};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

mod service;
mod ui;

const NODE: &[u8] = include_bytes!(env!("NOVI_EMBEDDED_NODE"));
const SCANNER: &[u8] = include_bytes!(env!("NOVI_EMBEDDED_SCANNER"));
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Queue {
    movies: u16,
    shows: u16,
    preset: &'static str,
    playlists: bool,
    starter_only: bool,
    pack_misses: bool,
    saved_titles: &'static str,
}

impl Queue {
    fn new(
        movies: &str,
        shows: &str,
        preset: &'static str,
        playlists: bool,
    ) -> Result<Self, &'static str> {
        let count = |value: &str| {
            value
                .trim()
                .parse::<u16>()
                .ok()
                .filter(|count| *count <= 5000)
        };
        let movies = count(movies).ok_or("Enter a movie count from 0 to 5000.")?;
        let shows = count(shows).ok_or("Enter a TV show count from 0 to 5000.")?;
        if movies == 0 && shows == 0 {
            return Err("Choose at least one movie or TV show.");
        }
        Ok(Self {
            movies,
            shows,
            preset,
            playlists,
            starter_only: false,
            pack_misses: false,
            saved_titles: "recheck",
        })
    }

    fn args(self) -> Vec<OsString> {
        let mut args = vec![
            "--movies".into(),
            self.movies.to_string().into(),
            "--shows".into(),
            self.shows.to_string().into(),
            "--preset".into(),
            self.preset.into(),
        ];
        if self.playlists {
            args.push("--include-playlists".into());
        }
        if self.starter_only {
            args.push("--starter-only".into());
        }
        if self.pack_misses {
            args.push("--pack-misses".into());
        }
        args.extend(["--saved-titles".into(), self.saved_titles.into()]);
        args
    }
}

/// How a scan treats titles that already have a saved link.
fn saved_titles(value: &str) -> &'static str {
    match value {
        "skip" => "skip",
        "all" => "all",
        _ => "recheck",
    }
}

#[derive(Clone, Copy)]
enum Target {
    Dev,
    Production,
}
impl Target {
    fn name(self) -> &'static str {
        match self {
            Self::Dev => "dev",
            Self::Production => "production",
        }
    }
}

struct Run {
    id: u128,
    queue: Queue,
}
impl Run {
    fn load(data: &Path, target: Target) -> io::Result<Self> {
        let value = fs::read_to_string(data.join(format!("last-{}.txt", target.name())))?;
        let fields: Vec<_> = value.split_whitespace().collect();
        let invalid = || {
            io::Error::new(
                io::ErrorKind::InvalidData,
                "The last scan record is invalid.",
            )
        };
        let [id, movies, shows, preset, playlists, rest @ ..] = fields.as_slice() else {
            return Err(invalid());
        };
        let preset = match *preset {
            "standard" => "standard",
            "compact" => "compact",
            "cinema" => "cinema",
            _ => return Err(invalid()),
        };
        let mut queue =
            Queue::new(movies, shows, preset, *playlists == "true").map_err(|_| invalid())?;
        queue.starter_only = rest.first() == Some(&"true");
        queue.pack_misses = rest.get(1) == Some(&"true");
        queue.saved_titles = saved_titles(rest.get(2).copied().unwrap_or("recheck"));
        Ok(Self {
            id: id.parse().map_err(|_| invalid())?,
            queue,
        })
    }

    fn save(&self, data: &Path, target: Target) -> io::Result<()> {
        fs::write(
            data.join(format!("last-{}.txt", target.name())),
            format!(
                "{} {} {} {} {} {} {} {}",
                self.id,
                self.queue.movies,
                self.queue.shows,
                self.queue.preset,
                self.queue.playlists,
                self.queue.starter_only,
                self.queue.pack_misses,
                self.queue.saved_titles
            ),
        )
    }
}

struct Runtime {
    path: PathBuf,
}
impl Runtime {
    fn new(data: &Path) -> io::Result<Self> {
        let path = data.join(format!("runtime-{}-{}", std::process::id(), timestamp()));
        fs::create_dir(&path)?;
        let runtime = Self { path };
        io::copy(
            &mut flate2::read::GzDecoder::new(NODE),
            &mut fs::File::create(runtime.path.join("node.exe"))?,
        )?;
        fs::write(runtime.path.join("curate-torrents.mjs"), SCANNER)?;
        Ok(runtime)
    }

    fn command(&self) -> Command {
        let mut command = Command::new(self.path.join("node.exe"));
        command
            .creation_flags(CREATE_NO_WINDOW)
            .env_remove("NODE_OPTIONS");
        command
    }
}
impl Drop for Runtime {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.path.join("curate-torrents.mjs"));
        let _ = fs::remove_file(self.path.join("node.exe"));
        let _ = fs::remove_dir(&self.path);
    }
}

enum Event {
    Line(String),
    CurrentScan(Option<String>),
    Reviews(serde_json::Value),
    Finished(String),
}

enum Review {
    List,
    Keep(u32),
    Promote(u32),
}

struct Job {
    data: PathBuf,
    config: PathBuf,
    target: Target,
    run: Run,
    scan: bool,
    publish: bool,
    add_cached: bool,
    queue_uncached: bool,
    retry: bool,
    review: Option<Review>,
}
impl Job {
    fn execute(&self, stop: &AtomicBool, events: &Sender<Event>) -> io::Result<()> {
        let runtime = Runtime::new(&self.data)?;
        let profile = profile_path(&self.config, &self.data);
        let database = self
            .data
            .join(format!("{}-{}.sqlite", self.target.name(), self.run.id));
        let scanner = runtime.path.join("curate-torrents.mjs");
        let mut command = runtime.command();
        command
            .current_dir(&self.data)
            .env("NOVI_CURATION_PROFILE_PATH", &profile)
            .arg("--env-file")
            .arg(&self.config)
            .arg(&scanner);
        if profile.is_file() {
            command.env(
                "NOVI_CURATION_CACHE_BUDGET_PATH",
                profile.with_file_name("torbox-cache-budget.sqlite"),
            );
        }
        if let Some(review) = &self.review {
            command
                .arg("review")
                .arg("--target")
                .arg(self.target.name())
                .arg("--db")
                .arg(&database);
            match review {
                Review::List => {}
                Review::Keep(id) => {
                    command.arg("--keep").arg(id.to_string());
                }
                Review::Promote(id) => {
                    command.arg("--promote").arg(id.to_string());
                }
            }
            return run_child(&mut command, stop, events);
        }
        if self.scan {
            let mut scan = runtime.command();
            scan.current_dir(&self.data)
                .env("NOVI_CURATION_PROFILE_PATH", &profile)
                .env("NOVI_CURATION_DESKTOP", "1")
                .arg("--env-file")
                .arg(&self.config)
                .arg(&scanner)
                .arg("scan")
                .arg("--target")
                .arg(self.target.name())
                .arg("--db")
                .arg(&database)
                .args(self.run.queue.args());
            if self.retry {
                scan.arg("--retry");
            }
            run_child(&mut scan, stop, events)?;
        }
        if self.publish {
            let _ = events.send(Event::Line(format!(
                "Publishing to {}…",
                self.target.name()
            )));
            command
                .arg("publish")
                .arg("--target")
                .arg(self.target.name())
                .arg("--db")
                .arg(&database);
            if self.add_cached {
                command.arg("--add-cached");
            }
            if self.queue_uncached {
                command.arg("--queue-uncached");
            }
            run_child(&mut command, stop, events)?;
        }
        Ok(())
    }
}

fn scanner_event(line: String) -> Event {
    if let Some(current) = line
        .strip_prefix("NOVI_SCAN ")
        .and_then(|payload| serde_json::from_str(payload).ok())
    {
        return Event::CurrentScan(current);
    }
    line.strip_prefix("NOVI_REVIEW ")
        .and_then(|payload| serde_json::from_str(payload).ok())
        .map_or_else(|| Event::Line(line), Event::Reviews)
}

fn run_child(command: &mut Command, stop: &AtomicBool, events: &Sender<Event>) -> io::Result<()> {
    let cancelled = || {
        io::Error::new(
            io::ErrorKind::Interrupted,
            "Stopped. Completed scan work is saved.",
        )
    };
    if stop.load(Ordering::Relaxed) {
        return Err(cancelled());
    }
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let read = |pipe: Box<dyn io::Read + Send>, parse: fn(String) -> Event| {
        let sender = events.clone();
        thread::spawn(move || {
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                let _ = sender.send(parse(line));
            }
        })
    };
    let stdout = read(Box::new(child.stdout.take().unwrap()), scanner_event);
    let stderr = read(Box::new(child.stderr.take().unwrap()), Event::Line);
    let result = loop {
        if stop.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            break Err(cancelled());
        }
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break Ok(()),
            Ok(Some(_)) => {
                break Err(io::Error::other(
                    "The operation stopped. See the activity log.",
                ))
            }
            Ok(None) => thread::sleep(Duration::from_millis(100)),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err(error);
            }
        }
    };
    let _ = stdout.join();
    let _ = stderr.join();
    result
}

/// The preview deployment profile beside the configuration directory.
fn profile_path(config: &Path, data: &Path) -> PathBuf {
    config
        .parent()
        .unwrap_or(data)
        .join(".novi")
        .join("cloud-shared-preview-secrets.json")
}

fn timestamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
}

fn launch(job: Job, stop: Arc<AtomicBool>, events: Sender<Event>) {
    thread::spawn(move || {
        let status = match job.execute(&stop, &events) {
            Ok(()) if job.review.is_some() => "Pack review updated.".into(),
            Ok(()) if job.publish => "Publish complete.".into(),
            Ok(()) => "Scan complete. Review the activity before publishing.".into(),
            Err(error) => error.to_string(),
        };
        let _ = events.send(Event::Finished(status));
    });
}

fn main() {
    let data = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("Novi Curation");
    if std::env::args_os().any(|arg| arg == "--self-test") {
        let result = fs::create_dir_all(&data)
            .and_then(|_| Runtime::new(&data))
            .and_then(|runtime| {
                runtime
                    .command()
                    .arg(runtime.path.join("curate-torrents.mjs"))
                    .arg("--help")
                    .output()
            });
        if !result.is_ok_and(|output| {
            output.status.success()
                && String::from_utf8_lossy(&output.stdout).contains("--movies N --shows N")
        }) {
            std::process::exit(1);
        }
        return;
    }
    ui::run(data);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scanner_progress_sets_and_clears_the_current_title_without_logging_protocol_lines() {
        assert!(matches!(
            scanner_event(r#"NOVI_SCAN "Searching Grey's Anatomy""#.into()),
            Event::CurrentScan(Some(title)) if title == "Searching Grey's Anatomy"
        ));
        assert!(matches!(
            scanner_event("NOVI_SCAN null".into()),
            Event::CurrentScan(None)
        ));
        assert!(matches!(
            scanner_event("[22:24:28] Started Example".into()),
            Event::Line(_)
        ));
    }

    #[test]
    fn zero_disables_one_category_and_empty_queues_are_rejected() {
        assert_eq!(
            Queue::new("50", "0", "standard", false).unwrap().args(),
            [
                "--movies",
                "50",
                "--shows",
                "0",
                "--preset",
                "standard",
                "--saved-titles",
                "recheck"
            ]
            .map(OsString::from)
        );
        assert!(Queue::new("0", "0", "standard", false).is_err());
        assert!(Queue::new("0", "5001", "standard", false).is_err());
        assert!(Queue::new("0", "50", "cinema", true)
            .unwrap()
            .args()
            .contains(&OsString::from("--include-playlists")));
        assert_eq!(saved_titles("skip"), "skip");
        assert_eq!(saved_titles("unknown"), "recheck");
    }
}
