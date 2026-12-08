//! The local Saved versions service: a long-running `serve` child process and
//! the loopback forwarder behind the window's same-origin `/api` requests.

use super::{Runtime, Target};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const TOKEN_HEADER: &str = "x-novi-curation-token";
const MAX_REQUEST: usize = 256 * 1024;
const MAX_RESPONSE: u64 = 16 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq)]
pub enum ServiceEvent {
    Ready { id: u128, port: u16, token: String },
    Log { id: u128, line: String },
    Exited { id: u128 },
}

/// Where `/api` requests go. Empty until the running service reports its port.
pub type Endpoint = Arc<Mutex<Option<(u16, String)>>>;

pub struct Service {
    pub id: u128,
    pub target: Target,
    child: Child,
    // Dropped after `child` stops, so the extracted runtime can be removed.
    _runtime: Runtime,
}

impl Service {
    pub fn start(
        data: &Path,
        config: &Path,
        target: Target,
        id: u128,
        notify: impl Fn(ServiceEvent) + Clone + Send + 'static,
    ) -> io::Result<Self> {
        let runtime = Runtime::new(data)?;
        let mut command = runtime.command();
        command
            .current_dir(data)
            .env("NOVI_CURATION_PROFILE_PATH", super::profile_path(config, data))
            .arg("--env-file")
            .arg(config)
            .arg(runtime.path.join("curate-torrents.mjs"))
            .arg("serve")
            .arg("--target")
            .arg(target.name())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = command.spawn()?;
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        let out = notify.clone();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                out(ready_event(id, &line).unwrap_or(ServiceEvent::Log { id, line }));
            }
            out(ServiceEvent::Exited { id });
        });
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if !line.contains("ExperimentalWarning") && !line.contains("--trace-warnings") {
                    notify(ServiceEvent::Log { id, line });
                }
            }
        });
        Ok(Self {
            id,
            target,
            child,
            _runtime: runtime,
        })
    }
}

impl Drop for Service {
    fn drop(&mut self) {
        // Closing standard input asks the service to stop; kill covers a hang.
        drop(self.child.stdin.take());
        for _ in 0..20 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn ready_event(id: u128, line: &str) -> Option<ServiceEvent> {
    let value: serde_json::Value = serde_json::from_str(line.strip_prefix("NOVI_SERVE ")?).ok()?;
    let port = u16::try_from(value.get("port")?.as_u64()?).ok()?;
    let token = value.get("token")?.as_str()?;
    (port > 0 && token.len() >= 32 && token.bytes().all(|byte| byte.is_ascii_hexdigit())).then(|| {
        ServiceEvent::Ready {
            id,
            port,
            token: token.into(),
        }
    })
}

pub struct Forwarded {
    pub status: u16,
    pub content_type: String,
    pub body: Vec<u8>,
}

/// Sends one same-origin `/api` request to the service and returns its reply.
pub fn forward(
    endpoint: &Endpoint,
    method: &str,
    path: &str,
    content_type: Option<&str>,
    body: &[u8],
) -> Forwarded {
    let unavailable = |status: u16, detail: &str| Forwarded {
        status,
        content_type: "application/json".into(),
        body: serde_json::json!({ "detail": detail }).to_string().into_bytes(),
    };
    if !matches!(method, "GET" | "POST" | "DELETE")
        || !path.starts_with("/api/")
        || path.bytes().any(|byte| byte.is_ascii_control() || byte == b' ')
    {
        return unavailable(400, "This request is not supported.");
    }
    if body.len() > MAX_REQUEST {
        return unavailable(413, "This request is too large.");
    }
    let Some((port, token)) = endpoint.lock().ok().and_then(|value| value.clone()) else {
        return unavailable(503, "Saved versions are still connecting. Try again in a moment.");
    };
    let content_type = content_type
        .filter(|value| !value.bytes().any(|byte| byte.is_ascii_control()))
        .unwrap_or("application/json");
    exchange(port, &token, method, path, content_type, body).unwrap_or_else(|_| {
        unavailable(502, "The local Saved versions service did not respond. Check the activity log.")
    })
}

fn exchange(
    port: u16,
    token: &str,
    method: &str,
    path: &str,
    content_type: &str,
    body: &[u8],
) -> io::Result<Forwarded> {
    let mut stream = TcpStream::connect(("127.0.0.1", port))?;
    // Indexer and TorBox calls can be slow; the service bounds its own work.
    stream.set_read_timeout(Some(Duration::from_secs(180)))?;
    stream.set_write_timeout(Some(Duration::from_secs(30)))?;
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n{TOKEN_HEADER}: {token}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n\r\n",
        body.len()
    )?;
    stream.write_all(body)?;
    let mut response = Vec::new();
    stream.take(MAX_RESPONSE).read_to_end(&mut response)?;
    parse_response(&response).ok_or_else(|| io::Error::other("Invalid service response."))
}

fn parse_response(response: &[u8]) -> Option<Forwarded> {
    let split = response.windows(4).position(|window| window == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&response[..split]).ok()?;
    let mut lines = head.split("\r\n");
    let status = lines.next()?.split(' ').nth(1)?.parse().ok()?;
    let content_type = lines
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-type"))
        .map_or("application/json".into(), |(_, value)| value.trim().to_string());
    Some(Forwarded {
        status,
        content_type,
        body: response[split + 4..].to_vec(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_well_formed_ready_line_reports_the_service_port() {
        let token = "a".repeat(64);
        assert_eq!(
            ready_event(7, &format!(r#"NOVI_SERVE {{"port":51234,"token":"{token}"}}"#)),
            Some(ServiceEvent::Ready { id: 7, port: 51234, token })
        );
        assert_eq!(ready_event(7, r#"NOVI_SERVE {"port":0,"token":"abc"}"#), None);
        assert_eq!(ready_event(7, "Saved versions are connected."), None);
    }

    #[test]
    fn responses_keep_status_type_and_body() {
        let parsed = parse_response(
            b"HTTP/1.1 409 Conflict\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}",
        )
        .unwrap();
        assert_eq!((parsed.status, parsed.content_type.as_str(), parsed.body.as_slice()), (409, "application/json", &b"{}"[..]));
    }

    #[test]
    fn requests_wait_for_the_service_and_reject_other_paths() {
        let endpoint: Endpoint = Arc::new(Mutex::new(None));
        assert_eq!(forward(&endpoint, "GET", "/api/v1/admin/saved-versions", None, b"").status, 503);
        assert_eq!(forward(&endpoint, "GET", "/index.html", None, b"").status, 400);
        assert_eq!(forward(&endpoint, "PUT", "/api/v1/admin/saved-versions", None, b"").status, 400);
    }
}
