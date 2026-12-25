use super::service::{self, Endpoint, Service, ServiceEvent};
use super::{launch, timestamp, Event, Job, Queue, Review, Run, Target};
use serde::Deserialize;
use serde_json::json;
use std::borrow::Cow;
use std::collections::VecDeque;
use std::ffi::OsString;
use std::fs;
use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::thread;
use std::time::{Duration, Instant};
use tao::{
    dpi::LogicalSize,
    event::{Event as WindowEvent, WindowEvent as NativeEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    platform::windows::WindowExtWindows,
    window::{Theme, Window, WindowBuilder},
};
use windows_sys::Win32::{
    Foundation::HWND,
    UI::{
        Controls::Dialogs::{GetOpenFileNameW, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OPENFILENAMEW},
        WindowsAndMessaging::{
            MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONERROR, MB_ICONWARNING, MB_OK, MB_YESNO,
        },
    },
};
use wry::{
    http::Response, NewWindowResponse, WebContext, WebView, WebViewBuilder,
    WebViewBuilderExtWindows,
};

const UI: &str = include_str!(env!("NOVI_EMBEDDED_DESKTOP_UI"));
const LOG_LIMIT: usize = 400;
const UI_URL: &str = "novi://app/index.html";
const WINDOWS_UI_URL: &str = "https://novi.app/index.html";

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Action {
    Start,
    Resume,
    Publish,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum Request {
    Ready,
    ChooseConfig,
    Theme {
        dark: bool,
    },
    Stop,
    SavedVersions {
        production: bool,
    },
    /// Sent by the Saved versions service threads, never by the page.
    #[serde(skip)]
    Service(ServiceEvent),
    Review {
        production: bool,
        decision: Option<String>,
        id: Option<u32>,
    },
    Run {
        action: Action,
        production: bool,
        movies: String,
        shows: String,
        preset: String,
        playlists: bool,
        #[serde(default)]
        starter_only: bool,
        #[serde(default)]
        pack_misses: bool,
        #[serde(default)]
        saved_titles: String,
        #[serde(flatten)]
        publishing: Publishing,
    },
}

#[derive(Deserialize)]
struct Publishing {
    auto: bool,
    add_cached: bool,
    queue_uncached: bool,
}

struct App {
    data: PathBuf,
    config: Option<PathBuf>,
    dark: bool,
    status: String,
    current_scan: Option<String>,
    log: VecDeque<String>,
    reviews: Option<serde_json::Value>,
    events: Option<mpsc::Receiver<Event>>,
    stop: Option<Arc<AtomicBool>>,
    closing: bool,
    service: Option<Service>,
    service_target: Option<&'static str>,
    service_state: &'static str,
    service_message: Option<String>,
    endpoint: Endpoint,
}

impl App {
    fn new(data: PathBuf) -> Self {
        let dark = fs::read_to_string(data.join("theme.txt")).as_deref().ok() != Some("light");
        let config = config_path(&data);
        Self {
            data,
            config,
            dark,
            status: "Ready".into(),
            current_scan: None,
            log: VecDeque::new(),
            reviews: None,
            events: None,
            stop: None,
            closing: false,
            service: None,
            service_target: None,
            service_state: "idle",
            service_message: None,
            endpoint: Arc::new(Mutex::new(None)),
        }
    }

    fn set_endpoint(&self, value: Option<(u16, String)>) {
        if let Ok(mut endpoint) = self.endpoint.lock() {
            *endpoint = value;
        }
    }

    /// Starts the Saved versions service for `target`, replacing another target's.
    fn saved_versions(&mut self, target: Target, proxy: &EventLoopProxy<Request>) {
        let current = self.service.as_ref().map(|service| service.target.name());
        if current == Some(target.name()) {
            return;
        }
        self.stop_service();
        self.service_target = Some(target.name());
        let Some(config) = self.config.clone().filter(|path| path.is_file()) else {
            self.service_state = "failed";
            self.service_message = Some("Choose a valid Novi environment file.".into());
            return;
        };
        let proxy = proxy.clone();
        let notify = move |event| {
            let _ = proxy.send_event(Request::Service(event));
        };
        match Service::start(&self.data, &config, target, timestamp(), notify) {
            Ok(service) => {
                self.service = Some(service);
                self.service_state = "starting";
                self.service_message = None;
            }
            Err(error) => {
                self.service_state = "failed";
                self.service_message = Some(error.to_string());
            }
        }
    }

    fn stop_service(&mut self) {
        self.set_endpoint(None);
        self.service = None;
        self.service_target = None;
        self.service_state = "idle";
        self.service_message = None;
    }

    fn service_event(&mut self, event: ServiceEvent) {
        let current = self.service.as_ref().map(|service| service.id);
        match event {
            ServiceEvent::Ready { id, port, token } if Some(id) == current => {
                self.set_endpoint(Some((port, token)));
                self.service_state = "ready";
            }
            ServiceEvent::Log { id, line } if Some(id) == current => {
                self.push(format!("Saved versions · {line}"));
                self.service_message = Some(line);
            }
            ServiceEvent::Exited { id } if Some(id) == current => {
                self.set_endpoint(None);
                self.service = None;
                self.service_state = "failed";
                if self.service_message.is_none() {
                    self.service_message = Some("The Saved versions service stopped.".into());
                }
            }
            _ => {}
        }
    }

    fn push(&mut self, message: String) {
        if self.log.len() == LOG_LIMIT {
            self.log.pop_front();
        }
        self.log.push_back(message);
    }

    fn send(&self, web: &WebView) {
        let state = json!({
            "config": self.config, "dark": self.dark, "status": self.status, "busy": self.events.is_some(),
            "currentScan": self.current_scan,
            "log": self.log, "reviews": self.reviews, "devLast": Run::load(&self.data, Target::Dev).is_ok(),
            "productionLast": Run::load(&self.data, Target::Production).is_ok(),
            "savedVersions": {
                "target": self.service_target, "state": self.service_state, "message": self.service_message,
            },
        });
        let _ = web.evaluate_script(&format!(
            "window.dispatchEvent(new CustomEvent('novi-state',{{detail:{state}}}));"
        ));
    }

    fn choose_config(&mut self, hwnd: HWND) {
        if self.events.is_some() {
            return;
        }
        if let Some(path) = choose_config(hwnd) {
            match fs::write(
                self.data.join("config-path.txt"),
                path.to_string_lossy().as_bytes(),
            ) {
                Ok(()) => {
                    // Saved versions reconnect with the new configuration.
                    self.stop_service();
                    self.config = Some(path);
                }
                Err(error) => self.status = error.to_string(),
            }
        }
    }

    fn stop(&mut self) {
        if let Some(stop) = &self.stop {
            stop.store(true, Ordering::Relaxed);
            self.status = "Stopping…".into();
        }
    }

    fn start(
        &mut self,
        hwnd: HWND,
        action: Action,
        target: Target,
        queue: Result<Queue, &'static str>,
        publishing: Publishing,
    ) {
        if self.events.is_some() {
            return;
        }
        let Some(config) = self.config.clone().filter(|path| path.is_file()) else {
            self.status = "Choose a valid Novi environment file.".into();
            return;
        };
        let publish = matches!(action, Action::Publish) || publishing.auto;
        let run = if matches!(action, Action::Start) {
            match queue {
                Ok(queue) => Run {
                    id: timestamp(),
                    queue,
                },
                Err(error) => {
                    self.status = error.into();
                    return;
                }
            }
        } else {
            match Run::load(&self.data, target) {
                Ok(run) => run,
                Err(error) => {
                    self.status = error.to_string();
                    return;
                }
            }
        };
        if publish
            && matches!(target, Target::Production)
            && message(
                hwnd,
                "Publish this run to production (novi.stream)?",
                MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING,
            ) != IDYES
        {
            return;
        }
        if matches!(action, Action::Start) {
            if let Err(error) = run.save(&self.data, target) {
                self.status = error.to_string();
                return;
            }
        }
        let (sender, receiver) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        self.events = Some(receiver);
        self.stop = Some(stop.clone());
        self.log.clear();
        if matches!(action, Action::Start | Action::Resume) {
            self.reviews = None;
        }
        let scan = !matches!(action, Action::Publish);
        self.status = if scan { "Scanning…" } else { "Publishing…" }.into();
        self.push(format!(
            "{} · {} movies · {} TV shows · {}",
            target.name(),
            run.queue.movies,
            run.queue.shows,
            run.queue.preset
        ));
        launch(
            Job {
                data: self.data.clone(),
                config,
                target,
                run,
                scan,
                publish,
                add_cached: publishing.add_cached,
                queue_uncached: publishing.queue_uncached,
                retry: matches!(action, Action::Resume),
                review: None,
            },
            stop,
            sender,
        );
    }

    fn review(&mut self, hwnd: HWND, target: Target, review: Review) {
        if self.events.is_some() {
            return;
        }
        let Some(config) = self.config.clone().filter(|path| path.is_file()) else {
            self.status = "Choose a valid Novi environment file.".into();
            return;
        };
        let Ok(run) = Run::load(&self.data, target) else {
            self.status = "Run a scan for this target first.".into();
            return;
        };
        if matches!(review, Review::Promote(_)) && message(hwnd,
            &format!("Make the verified pack the default on {}? TorBox may add the cached pack to your account.", target.name()),
            MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING) != IDYES { return; }
        let (sender, receiver) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        self.events = Some(receiver);
        self.stop = Some(stop.clone());
        self.status = "Checking pack review…".into();
        launch(
            Job {
                data: self.data.clone(),
                config,
                target,
                run,
                scan: false,
                publish: false,
                add_cached: false,
                queue_uncached: false,
                retry: false,
                review: Some(review),
            },
            stop,
            sender,
        );
    }

    fn drain(&mut self) -> bool {
        let mut changed = false;
        for _ in 0..200 {
            let Some(event) = self
                .events
                .as_ref()
                .and_then(|receiver| receiver.try_recv().ok())
            else {
                break;
            };
            changed = true;
            match event {
                Event::Line(line) => self.push(line),
                Event::CurrentScan(current) => self.current_scan = current,
                Event::Reviews(reviews) => self.reviews = Some(reviews),
                Event::Finished(status) => {
                    self.events = None;
                    self.stop = None;
                    self.current_scan = None;
                    self.status = status;
                }
            }
        }
        changed
    }
}

fn config_path(data: &Path) -> Option<PathBuf> {
    let saved = fs::read_to_string(data.join("config-path.txt"))
        .ok()
        .map(PathBuf::from);
    if saved.as_ref().is_some_and(|path| path.is_file()) {
        return saved;
    }
    [
        std::env::current_dir().ok(),
        std::env::current_exe()
            .ok()
            .and_then(|path| path.parent().map(Path::to_owned)),
    ]
    .into_iter()
    .flatten()
    .find_map(|base| {
        base.ancestors()
            .map(|root| root.join(".env.local"))
            .find(|path| path.is_file())
    })
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}
fn message(hwnd: HWND, text: &str, flags: u32) -> i32 {
    unsafe {
        MessageBoxW(
            hwnd,
            wide(text).as_ptr(),
            wide("Novi Curation").as_ptr(),
            flags,
        )
    }
}

fn choose_config(hwnd: HWND) -> Option<PathBuf> {
    let mut file = vec![0u16; 32768];
    let title = wide("Choose your Novi environment file");
    let filter = wide("All files\0*.*\0");
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: hwnd,
        lpstrFile: file.as_mut_ptr(),
        nMaxFile: file.len() as u32,
        lpstrTitle: title.as_ptr(),
        lpstrFilter: filter.as_ptr(),
        Flags: OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR,
        ..unsafe { std::mem::zeroed() }
    };
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        return None;
    }
    let len = file
        .iter()
        .position(|unit| *unit == 0)
        .unwrap_or(file.len());
    Some(PathBuf::from(OsString::from_wide(&file[..len])))
}

fn set_theme(window: &Window, dark: bool) {
    window.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));
}

pub fn run(data: PathBuf) {
    if let Err(error) = fs::create_dir_all(&data) {
        message(null_mut(), &error.to_string(), MB_OK | MB_ICONERROR);
        return;
    }
    let mut app = App::new(data);
    let event_loop = EventLoopBuilder::<Request>::with_user_event().build();
    let Ok(window) = WindowBuilder::new()
        .with_title("Novi Curation")
        .with_inner_size(LogicalSize::new(980, 820))
        .with_min_inner_size(LogicalSize::new(520, 600))
        .with_theme(Some(if app.dark { Theme::Dark } else { Theme::Light }))
        .build(&event_loop)
    else {
        message(
            null_mut(),
            "The desktop window could not be created.",
            MB_OK | MB_ICONERROR,
        );
        return;
    };
    let hwnd = window.hwnd() as HWND;
    let proxy = event_loop.create_proxy();
    let service_proxy = event_loop.create_proxy();
    let endpoint = app.endpoint.clone();
    let mut context = WebContext::new(Some(app.data.join("webview")));
    let web = WebViewBuilder::new_with_web_context(&mut context)
        .with_https_scheme(true)
        .with_asynchronous_custom_protocol("novi".into(), move |_, request, responder| {
            let path = request.uri().path();
            if path == "/index.html" {
                responder.respond(
                    Response::builder()
                        .header("content-type", "text/html; charset=utf-8")
                        .body(Cow::Borrowed(UI.as_bytes()))
                        .unwrap(),
                );
            } else if path.starts_with("/api/") {
                // Same-origin API calls from the Saved versions components go
                // to the local service, off the window thread.
                let endpoint = endpoint.clone();
                let method = request.method().as_str().to_owned();
                let target = request
                    .uri()
                    .path_and_query()
                    .map_or_else(String::new, |value| value.as_str().to_owned());
                let content_type = request
                    .headers()
                    .get("content-type")
                    .and_then(|value| value.to_str().ok())
                    .map(str::to_owned);
                let body = request.into_body();
                thread::spawn(move || {
                    let reply = service::forward(&endpoint, &method, &target, content_type.as_deref(), &body);
                    let response = Response::builder()
                        .status(reply.status)
                        .header("content-type", reply.content_type)
                        .header("cache-control", "no-store")
                        .body(Cow::Owned(reply.body))
                        .unwrap_or_else(|_| {
                            Response::builder()
                                .status(502)
                                .body(Cow::Borrowed(&[][..]))
                                .unwrap()
                        });
                    responder.respond(response);
                });
            } else {
                responder.respond(
                    Response::builder()
                        .status(404)
                        .body(Cow::Borrowed(&[][..]))
                        .unwrap(),
                );
            }
        })
        .with_url(UI_URL)
        .with_background_color((17, 20, 28, 255))
        .with_navigation_handler(|url| matches!(url.as_str(), UI_URL | WINDOWS_UI_URL))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_ipc_handler(move |request| {
            if request.body().len() <= 4096
                && matches!(request.uri().to_string().as_str(), UI_URL | WINDOWS_UI_URL)
            {
                if let Ok(value) = serde_json::from_str::<Request>(request.body()) {
                    let _ = proxy.send_event(value);
                }
            }
        })
        .build(&window);
    let web = match web {
        Ok(web) => web,
        Err(_) => {
            message(
                hwnd,
                "Novi Curation needs the Microsoft Edge WebView2 Runtime to open its interface.",
                MB_OK | MB_ICONERROR,
            );
            return;
        }
    };
    event_loop.run(move |event, _, flow| {
        match event {
            WindowEvent::UserEvent(request) => {
                match request {
                    Request::Ready => {}
                    Request::ChooseConfig => app.choose_config(hwnd),
                    Request::Theme { dark } => {
                        app.dark = dark;
                        set_theme(&window, dark);
                        if let Err(error) = fs::write(
                            app.data.join("theme.txt"),
                            if dark { "dark" } else { "light" },
                        ) {
                            app.push(format!("Could not save theme preference. {error}"));
                        }
                    }
                    Request::Stop => app.stop(),
                    Request::SavedVersions { production } => app.saved_versions(
                        if production {
                            Target::Production
                        } else {
                            Target::Dev
                        },
                        &service_proxy,
                    ),
                    Request::Service(event) => app.service_event(event),
                    Request::Review {
                        production,
                        decision,
                        id,
                    } => {
                        let target = if production {
                            Target::Production
                        } else {
                            Target::Dev
                        };
                        let review = match (decision.as_deref(), id) {
                            (None, None) => Some(Review::List),
                            (Some("keep"), Some(id)) => Some(Review::Keep(id)),
                            (Some("promote"), Some(id)) => Some(Review::Promote(id)),
                            _ => None,
                        };
                        if let Some(review) = review {
                            app.review(hwnd, target, review);
                        }
                    }
                    Request::Run {
                        action,
                        production,
                        movies,
                        shows,
                        preset,
                        playlists,
                        starter_only,
                        pack_misses,
                        saved_titles,
                        publishing,
                    } => {
                        let preset = match preset.as_str() {
                            "compact" => "compact",
                            "cinema" => "cinema",
                            _ => "standard",
                        };
                        let target = if production {
                            Target::Production
                        } else {
                            Target::Dev
                        };
                        app.start(
                            hwnd,
                            action,
                            target,
                            Queue::new(&movies, &shows, preset, playlists).map(|mut queue| {
                                queue.starter_only = starter_only;
                                queue.pack_misses = pack_misses && !starter_only;
                                queue.saved_titles = crate::saved_titles(&saved_titles);
                                queue
                            }),
                            publishing,
                        );
                    }
                }
                app.send(&web);
            }
            WindowEvent::WindowEvent {
                event: NativeEvent::CloseRequested,
                ..
            } => {
                if app.events.is_none() {
                    app.stop_service();
                    *flow = ControlFlow::Exit;
                    return;
                }
                if message(
                    hwnd,
                    "Stop the current operation and close Novi Curation?",
                    MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING,
                ) == IDYES
                {
                    app.closing = true;
                    app.stop();
                }
            }
            WindowEvent::MainEventsCleared if app.drain() => app.send(&web),
            _ => {}
        }
        *flow = if app.closing && app.events.is_none() {
            app.stop_service();
            ControlFlow::Exit
        } else if app.events.is_some() {
            ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(100))
        } else {
            ControlFlow::Wait
        };
    });
}
