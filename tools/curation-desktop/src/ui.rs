use super::{launch, timestamp, Event, Job, Queue, Run, Target};
use std::cell::RefCell;
use std::ffi::{c_void, OsString};
use std::fs;
use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc,
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
    Graphics::Gdi::{CreateFontW, DeleteObject, COLOR_BTNFACE, DEFAULT_CHARSET},
    System::LibraryLoader::GetModuleHandleW,
    UI::{
        Controls::{
            Dialogs::{GetOpenFileNameW, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OPENFILENAMEW},
            EM_SCROLLCARET, EM_SETLIMITTEXT, EM_SETSEL,
        },
        Input::KeyboardAndMouse::EnableWindow,
        WindowsAndMessaging::*,
    },
};

const CONFIGURE: u16 = 100;
const START: u16 = 101;
const RESUME: u16 = 102;
const PUBLISH: u16 = 103;
const STOP: u16 = 104;
const TARGET: u16 = 105;
const EDIT_LIMIT: usize = 100_000;

struct App {
    data: PathBuf,
    config: Option<PathBuf>,
    config_text: HWND,
    target: HWND,
    movies: HWND,
    shows: HWND,
    preset: HWND,
    playlists: HWND,
    auto: HWND,
    start: HWND,
    resume: HWND,
    publish: HWND,
    stop_button: HWND,
    status: HWND,
    log: HWND,
    font: *mut c_void,
    output: String,
    events: Option<mpsc::Receiver<Event>>,
    stop: Option<Arc<AtomicBool>>,
    closing: bool,
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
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

unsafe fn message(hwnd: HWND, text: &str, flags: u32) -> i32 {
    MessageBoxW(
        hwnd,
        wide(text).as_ptr(),
        wide("Novi Curation").as_ptr(),
        flags,
    )
}

unsafe fn control(
    parent: HWND,
    font: *mut c_void,
    class: &str,
    label: &str,
    style: u32,
    rect: [i32; 4],
    id: u16,
) -> HWND {
    let [x, y, width, height] = rect;
    let hwnd = CreateWindowExW(
        0,
        wide(class).as_ptr(),
        wide(label).as_ptr(),
        WS_CHILD | WS_VISIBLE | style,
        x,
        y,
        width,
        height,
        parent,
        id as usize as _,
        GetModuleHandleW(null()),
        null(),
    );
    SendMessageW(hwnd, WM_SETFONT, font as WPARAM, 1);
    hwnd
}

unsafe fn text(hwnd: HWND) -> String {
    let mut value = vec![0u16; GetWindowTextLengthW(hwnd) as usize + 1];
    let count = GetWindowTextW(hwnd, value.as_mut_ptr(), value.len() as i32);
    String::from_utf16_lossy(&value[..count as usize])
}

unsafe fn set_text(hwnd: HWND, text: &str) {
    SetWindowTextW(hwnd, wide(text).as_ptr());
}
unsafe fn checked(hwnd: HWND) -> bool {
    SendMessageW(hwnd, BM_GETCHECK, 0, 0) == 1
}

impl App {
    unsafe fn create(window: HWND, data: PathBuf) -> Self {
        let font = CreateFontW(
            -16,
            0,
            0,
            0,
            400,
            0,
            0,
            0,
            DEFAULT_CHARSET as u32,
            0,
            0,
            0,
            0,
            wide("Segoe UI").as_ptr(),
        );
        let add =
            |class, label, style, rect, id| control(window, font, class, label, style, rect, id);
        let label = |caption, rect| add("STATIC", caption, 0, rect, 0);
        label("Configuration", [20, 18, 140, 22]);
        let config_text = add("STATIC", "", 0x4000, [20, 45, 478, 24], 0); // SS_ENDELLIPSIS
        add(
            "BUTTON",
            "Choose file…",
            WS_TABSTOP,
            [508, 39, 126, 32],
            CONFIGURE,
        );
        label("Publish target", [20, 88, 150, 20]);
        let target = add(
            "COMBOBOX",
            "",
            WS_TABSTOP | CBS_DROPDOWNLIST as u32,
            [20, 111, 172, 140],
            TARGET,
        );
        label("Movies", [208, 88, 80, 20]);
        let movies = add(
            "EDIT",
            "50",
            WS_TABSTOP | WS_BORDER | ES_NUMBER as u32,
            [208, 111, 84, 28],
            0,
        );
        label("TV shows", [308, 88, 88, 20]);
        let shows = add(
            "EDIT",
            "0",
            WS_TABSTOP | WS_BORDER | ES_NUMBER as u32,
            [308, 111, 84, 28],
            0,
        );
        label("Size preset", [410, 88, 135, 20]);
        let preset = add(
            "COMBOBOX",
            "",
            WS_TABSTOP | CBS_DROPDOWNLIST as u32,
            [410, 111, 224, 140],
            0,
        );
        for (widget, items) in [
            (target, &["Dev / preview", "Production"][..]),
            (preset, &["Standard", "Compact", "Cinema"][..]),
        ] {
            for item in items {
                SendMessageW(widget, CB_ADDSTRING, 0, wide(item).as_ptr() as LPARAM);
            }
            SendMessageW(widget, CB_SETCURSEL, 0, 0);
        }
        label("Use 0 to skip a media type.", [208, 146, 300, 20]);
        let playlists = add(
            "BUTTON",
            "Include playlist titles",
            WS_TABSTOP | BS_AUTOCHECKBOX as u32,
            [20, 176, 230, 25],
            0,
        );
        let auto = add(
            "BUTTON",
            "Publish automatically after scan",
            WS_TABSTOP | BS_AUTOCHECKBOX as u32,
            [260, 176, 370, 25],
            0,
        );
        let start = add(
            "BUTTON",
            "Start new scan",
            WS_TABSTOP,
            [20, 219, 140, 34],
            START,
        );
        let resume = add(
            "BUTTON",
            "Resume / retry last",
            WS_TABSTOP,
            [170, 219, 154, 34],
            RESUME,
        );
        let publish = add(
            "BUTTON",
            "Publish last scan",
            WS_TABSTOP,
            [334, 219, 154, 34],
            PUBLISH,
        );
        let stop_button = add("BUTTON", "Stop", WS_TABSTOP, [498, 219, 136, 34], STOP);
        let status = label("Ready", [20, 270, 614, 23]);
        label("Activity", [20, 301, 140, 20]);
        let log = add(
            "EDIT",
            "",
            WS_TABSTOP
                | WS_BORDER
                | WS_VSCROLL
                | ES_MULTILINE as u32
                | ES_AUTOVSCROLL as u32
                | ES_READONLY as u32,
            [20, 326, 614, 210],
            0,
        );
        SendMessageW(log, EM_SETLIMITTEXT, EDIT_LIMIT, 0);
        let config = config_path(&data);
        let app = Self {
            data,
            config,
            config_text,
            target,
            movies,
            shows,
            preset,
            playlists,
            auto,
            start,
            resume,
            publish,
            stop_button,
            status,
            log,
            font,
            output: String::new(),
            events: None,
            stop: None,
            closing: false,
        };
        app.update_config();
        app.update_buttons();
        app
    }

    unsafe fn target(&self) -> Target {
        if SendMessageW(self.target, CB_GETCURSEL, 0, 0) == 1 {
            Target::Production
        } else {
            Target::Dev
        }
    }

    unsafe fn update_buttons(&self) {
        let idle = self.events.is_none();
        let saved = Run::load(&self.data, self.target()).is_ok();
        let configured = self.config.is_some();
        EnableWindow(self.start, (idle && configured) as i32);
        EnableWindow(self.resume, (idle && configured && saved) as i32);
        EnableWindow(self.publish, (idle && configured && saved) as i32);
        EnableWindow(self.stop_button, (!idle && !self.closing) as i32);
        EnableWindow(self.target, idle as i32);
    }

    unsafe fn update_config(&self) {
        let description = self
            .config
            .as_ref()
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Choose your Novi .env.local file to begin.".into());
        set_text(self.config_text, &description);
    }

    unsafe fn choose_config(&mut self, window: HWND) {
        if self.events.is_some() {
            return;
        }
        let mut file = vec![0u16; 32768];
        let mut dialog: OPENFILENAMEW = std::mem::zeroed();
        dialog.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
        dialog.hwndOwner = window;
        dialog.lpstrFile = file.as_mut_ptr();
        dialog.nMaxFile = file.len() as u32;
        let title = wide("Choose your Novi environment file");
        let filter = wide("All files\0*.*\0");
        dialog.lpstrTitle = title.as_ptr();
        dialog.lpstrFilter = filter.as_ptr();
        dialog.Flags = OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR;
        if GetOpenFileNameW(&mut dialog) != 0 {
            let len = file
                .iter()
                .position(|unit| *unit == 0)
                .unwrap_or(file.len());
            let path = PathBuf::from(OsString::from_wide(&file[..len]));
            if let Err(error) = fs::write(
                self.data.join("config-path.txt"),
                path.to_string_lossy().as_bytes(),
            ) {
                message(window, &error.to_string(), MB_OK | MB_ICONERROR);
                return;
            }
            self.config = Some(path);
            self.update_config();
            self.update_buttons();
        }
    }

    unsafe fn begin(&mut self, window: HWND, action: u16) {
        if self.events.is_some() {
            return;
        }
        let Some(config) = self.config.clone().filter(|path| path.is_file()) else {
            message(
                window,
                "Choose a valid Novi environment file.",
                MB_OK | MB_ICONWARNING,
            );
            return;
        };
        let target = self.target();
        let publish = action == PUBLISH || checked(self.auto);
        let run = if action == START {
            let preset = match SendMessageW(self.preset, CB_GETCURSEL, 0, 0) {
                1 => "compact",
                2 => "cinema",
                _ => "standard",
            };
            let queue = match Queue::new(
                &text(self.movies),
                &text(self.shows),
                preset,
                checked(self.playlists),
            ) {
                Ok(queue) => queue,
                Err(error) => {
                    message(window, error, MB_OK | MB_ICONWARNING);
                    return;
                }
            };
            Run {
                id: timestamp(),
                queue,
            }
        } else {
            match Run::load(&self.data, target) {
                Ok(run) => run,
                Err(error) => {
                    message(window, &error.to_string(), MB_OK | MB_ICONWARNING);
                    return;
                }
            }
        };
        if publish
            && matches!(target, Target::Production)
            && message(
                window,
                "Publish this run to production (novi.stream)?",
                MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING,
            ) != IDYES
        {
            return;
        }
        if action == START {
            if let Err(error) = run.save(&self.data, target) {
                message(window, &error.to_string(), MB_OK | MB_ICONERROR);
                return;
            }
        }
        let (sender, receiver) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        self.events = Some(receiver);
        self.stop = Some(stop.clone());
        self.output.clear();
        set_text(self.log, "");
        set_text(
            self.status,
            if action == PUBLISH {
                "Publishing…"
            } else {
                "Scanning…"
            },
        );
        self.append(&format!(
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
                scan: action != PUBLISH,
                publish,
                retry: action == RESUME,
            },
            stop,
            sender,
        );
        self.update_buttons();
    }

    unsafe fn append(&mut self, line: &str) {
        self.output.push_str(line);
        self.output.push_str("\r\n");
        if self.output.len() > EDIT_LIMIT {
            let cutoff = self.output.len() - EDIT_LIMIT * 3 / 4;
            if let Some(end) = self.output.as_bytes()[cutoff..]
                .iter()
                .position(|byte| *byte == b'\n')
            {
                self.output.drain(..cutoff + end + 1);
            }
        }
    }

    unsafe fn tick(&mut self, window: HWND) {
        let mut redraw = false;
        for _ in 0..200 {
            let Some(event) = self
                .events
                .as_ref()
                .and_then(|receiver| receiver.try_recv().ok())
            else {
                break;
            };
            match event {
                Event::Line(line) => {
                    self.append(&line);
                    redraw = true;
                }
                Event::Finished(status) => {
                    self.events = None;
                    self.stop = None;
                    set_text(self.status, &status);
                    self.update_buttons();
                    if self.closing {
                        DestroyWindow(window);
                        return;
                    }
                }
            }
        }
        if redraw {
            set_text(self.log, &self.output);
            let end = self.output.encode_utf16().count();
            SendMessageW(self.log, EM_SETSEL, end, end as LPARAM);
            SendMessageW(self.log, EM_SCROLLCARET, 0, 0);
        }
    }
}

unsafe extern "system" fn window_proc(window: HWND, event: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if event == WM_NCCREATE {
        let create = &*(l as *const CREATESTRUCTW);
        SetWindowLongPtrW(window, GWLP_USERDATA, create.lpCreateParams as isize);
        return DefWindowProcW(window, event, w, l);
    }
    let storage = GetWindowLongPtrW(window, GWLP_USERDATA) as *const RefCell<Option<App>>;
    if !storage.is_null() {
        if event == WM_CREATE {
            SetTimer(window, 1, 125, None);
            return 0;
        }
        if event == WM_DESTROY {
            KillTimer(window, 1);
            PostQuitMessage(0);
            return 0;
        }
        let Ok(mut state) = (*storage).try_borrow_mut() else {
            return DefWindowProcW(window, event, w, l);
        };
        if let Some(app) = state.as_mut() {
            match event {
                WM_COMMAND => match w as u16 {
                    CONFIGURE => app.choose_config(window),
                    START | RESUME | PUBLISH => app.begin(window, w as u16),
                    STOP => {
                        if let Some(stop) = &app.stop {
                            stop.store(true, Ordering::Relaxed);
                            set_text(app.status, "Stopping…");
                        }
                    }
                    TARGET => app.update_buttons(),
                    _ => {}
                },
                WM_TIMER => app.tick(window),
                WM_CLOSE if app.events.is_some() => {
                    if message(
                        window,
                        "Stop the current operation and close Novi Curation?",
                        MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING,
                    ) == IDYES
                    {
                        app.closing = true;
                        if let Some(stop) = &app.stop {
                            stop.store(true, Ordering::Relaxed);
                        }
                        set_text(app.status, "Stopping…");
                    }
                    return 0;
                }
                WM_GETMINMAXINFO => {
                    let info = &mut *(l as *mut MINMAXINFO);
                    info.ptMinTrackSize.x = 672;
                    info.ptMinTrackSize.y = 510;
                }
                WM_SIZE => {
                    let mut rect: RECT = std::mem::zeroed();
                    GetClientRect(window, &mut rect);
                    MoveWindow(
                        app.log,
                        20,
                        326,
                        (rect.right - 40).max(1),
                        (rect.bottom - 346).max(1),
                        1,
                    );
                }
                _ => return DefWindowProcW(window, event, w, l),
            }
            return 0;
        }
    }
    DefWindowProcW(window, event, w, l)
}

pub fn run(data: PathBuf) {
    unsafe {
        if let Err(error) = fs::create_dir_all(&data) {
            message(null_mut(), &error.to_string(), MB_OK | MB_ICONERROR);
            return;
        }
        let instance = GetModuleHandleW(null());
        let class_name = wide("NoviCurationWindow");
        let class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: instance,
            lpszClassName: class_name.as_ptr(),
            hCursor: LoadCursorW(null_mut(), IDC_ARROW),
            hbrBackground: (COLOR_BTNFACE + 1) as _,
            ..std::mem::zeroed()
        };
        RegisterClassW(&class);
        let app = RefCell::new(None);
        let window = CreateWindowExW(
            WS_EX_CONTROLPARENT,
            class_name.as_ptr(),
            wide("Novi Curation").as_ptr(),
            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            690,
            600,
            null_mut(),
            null_mut(),
            instance,
            (&app as *const RefCell<Option<App>>).cast::<c_void>(),
        );
        if window.is_null() {
            message(
                null_mut(),
                "The window could not be created.",
                MB_OK | MB_ICONERROR,
            );
            return;
        }
        app.replace(Some(App::create(window, data)));
        ShowWindow(window, SW_SHOWNORMAL);
        let mut event: MSG = std::mem::zeroed();
        while GetMessageW(&mut event, null_mut(), 0, 0) > 0 {
            if IsDialogMessageW(window, &event) == 0 {
                TranslateMessage(&event);
                DispatchMessageW(&event);
            }
        }
        if let Some(app) = app.into_inner() {
            DeleteObject(app.font);
        }
    }
}
