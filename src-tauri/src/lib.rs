use serde::Serialize;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    pub url: String,
    pub port: u16,
    pub running: bool,
    pub healthy: bool,
    pub restarts: u32,
    pub last_error: Option<String>,
}

struct ServerSupervisor {
    port: u16,
    url: String,
    child: Mutex<Option<Child>>,
    shutting_down: AtomicBool,
    running: AtomicBool,
    restarts: AtomicU32,
    last_error: Mutex<Option<String>>,
    server_script: Mutex<Option<PathBuf>>,
    dist_dir: Mutex<Option<PathBuf>>,
}

impl ServerSupervisor {
    fn new(port: u16) -> Arc<Self> {
        Arc::new(Self {
            port,
            url: format!("http://127.0.0.1:{port}"),
            child: Mutex::new(None),
            shutting_down: AtomicBool::new(false),
            running: AtomicBool::new(false),
            restarts: AtomicU32::new(0),
            last_error: Mutex::new(None),
            server_script: Mutex::new(None),
            dist_dir: Mutex::new(None),
        })
    }

    fn status(&self) -> ServerStatus {
        let healthy = check_health_http(self.port, Duration::from_millis(350));
        ServerStatus {
            url: self.url.clone(),
            port: self.port,
            running: self.running.load(Ordering::SeqCst),
            healthy,
            restarts: self.restarts.load(Ordering::SeqCst),
            last_error: self.last_error.lock().ok().and_then(|g| g.clone()),
        }
    }

    fn spawn_once(&self) -> Result<Child, String> {
        let script = self
            .server_script
            .lock()
            .map_err(|_| "supervisor lock poisoned".to_string())?
            .clone()
            .ok_or_else(|| "bundled server.mjs path missing".to_string())?;
        let dist = self
            .dist_dir
            .lock()
            .map_err(|_| "supervisor lock poisoned".to_string())?
            .clone();

        let mut cmd = Command::new("node");
        cmd.arg(&script)
            .env("NODE_ENV", "production")
            .env("FLASHSCORE_DESKTOP", "1")
            .env("HOST", "127.0.0.1")
            .env("PORT", self.port.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit());

        if let Some(d) = dist {
            cmd.env("FLASHSCORE_DIST_DIR", d);
        }

        let child = cmd.spawn().map_err(|e| format!("Failed to spawn local Node server: {e}"))?;
        self.running.store(true, Ordering::SeqCst);
        Ok(child)
    }

    fn stop_child(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut c) = guard.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        self.running.store(false, Ordering::SeqCst);
    }

    fn restart_now(&self) -> Result<ServerStatus, String> {
        self.stop_child();
        match self.spawn_once() {
            Ok(child) => {
                if let Ok(mut guard) = self.child.lock() {
                    *guard = Some(child);
                }
                self.restarts.fetch_add(1, Ordering::SeqCst);
                if let Ok(mut err) = self.last_error.lock() {
                    *err = None;
                }
                let _ = wait_for_health(self.port, Duration::from_secs(6));
                Ok(self.status())
            }
            Err(e) => {
                if let Ok(mut err) = self.last_error.lock() {
                    *err = Some(e.clone());
                }
                Err(e)
            }
        }
    }
}

fn pick_free_port(preferred: u16) -> u16 {
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", preferred)) {
        drop(listener);
        return preferred;
    }
    TcpListener::bind(("127.0.0.1", 0))
        .and_then(|l| l.local_addr())
        .map(|addr| addr.port())
        .unwrap_or(preferred)
}

fn check_health_http(port: u16, timeout: Duration) -> bool {
    let addr = match format!("127.0.0.1:{port}").parse() {
        Ok(a) => a,
        Err(_) => return false,
    };
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let req = format!("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 256];
    let n = stream.read(&mut buf).unwrap_or(0);
    if n == 0 {
        return false;
    }
    let head = String::from_utf8_lossy(&buf[..n]);
    head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
}

fn wait_for_health(port: u16, max_wait: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < max_wait {
        if check_health_http(port, Duration::from_millis(250)) {
            return true;
        }
        thread::sleep(Duration::from_millis(75));
    }
    false
}

fn resolve_server_paths(app: &AppHandle) -> (PathBuf, PathBuf) {
    let mut script_candidates = Vec::new();
    let mut dist_candidates = Vec::new();

    if let Ok(res_dir) = app.path().resource_dir() {
        script_candidates.push(res_dir.join("server.mjs"));
        script_candidates.push(res_dir.join("dist-server").join("server.mjs"));
        script_candidates.push(res_dir.join("_up_").join("dist-server").join("server.mjs"));
        dist_candidates.push(res_dir.join("dist"));
        dist_candidates.push(res_dir.join("_up_").join("dist"));
    }

    if let Ok(cwd) = std::env::current_dir() {
        script_candidates.push(cwd.join("dist-server").join("server.mjs"));
        dist_candidates.push(cwd.join("dist"));
    }

    let script = script_candidates
        .into_iter()
        .find(|p| p.exists())
        .unwrap_or_else(|| PathBuf::from("dist-server/server.mjs"));
    let dist = dist_candidates
        .into_iter()
        .find(|p| p.exists())
        .unwrap_or_else(|| PathBuf::from("dist"));

    (script, dist)
}

fn is_safe_http_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.len() > 4096 {
        return false;
    }
    trimmed.starts_with("https://") || trimmed.starts_with("http://")
}

fn start_supervisor_thread(sup: Arc<ServerSupervisor>) {
    thread::spawn(move || {
        let mut backoff_ms: u64 = 250;
        loop {
            if sup.shutting_down.load(Ordering::SeqCst) {
                break;
            }

            let exited = match sup.child.lock() {
                Ok(mut guard) => match guard.as_mut() {
                    Some(child) => match child.try_wait() {
                        Ok(Some(status)) => Some(format!("exited with {status}")),
                        Ok(None) => None,
                        Err(e) => Some(format!("wait error: {e}")),
                    },
                    None => Some("not running".to_string()),
                },
                Err(_) => break,
            };

            if let Some(reason) = exited {
                sup.running.store(false, Ordering::SeqCst);
                if sup.shutting_down.load(Ordering::SeqCst) {
                    break;
                }
                if let Ok(mut err) = sup.last_error.lock() {
                    *err = Some(reason);
                }
                thread::sleep(Duration::from_millis(backoff_ms));
                if sup.shutting_down.load(Ordering::SeqCst) {
                    break;
                }
                match sup.spawn_once() {
                    Ok(child) => {
                        if let Ok(mut guard) = sup.child.lock() {
                            *guard = Some(child);
                        }
                        sup.restarts.fetch_add(1, Ordering::SeqCst);
                        if wait_for_health(sup.port, Duration::from_secs(6)) {
                            backoff_ms = 250;
                            if let Ok(mut err) = sup.last_error.lock() {
                                *err = None;
                            }
                        } else {
                            backoff_ms = (backoff_ms * 2).min(5_000);
                        }
                    }
                    Err(e) => {
                        if let Ok(mut err) = sup.last_error.lock() {
                            *err = Some(e);
                        }
                        backoff_ms = (backoff_ms * 2).min(5_000);
                    }
                }
            } else {
                thread::sleep(Duration::from_millis(700));
            }
        }
    });
}

#[tauri::command]
fn get_server_status(sup: State<'_, Arc<ServerSupervisor>>) -> ServerStatus {
    sup.status()
}

#[tauri::command]
fn restart_local_server(sup: State<'_, Arc<ServerSupervisor>>) -> Result<ServerStatus, String> {
    sup.restart_now()
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !is_safe_http_url(&url) {
        return Err("Only http/https URLs are allowed.".to_string());
    }
    Command::new("xdg-open")
        .arg(url.trim())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to open browser: {e}"))?;
    Ok(())
}

#[tauri::command]
fn open_in_external_player(url: String, title: Option<String>) -> Result<String, String> {
    if !is_safe_http_url(&url) {
        return Err("Only http/https stream URLs are allowed.".to_string());
    }
    let clean_url = url.trim();
    let label = title.unwrap_or_else(|| "FlashScore Live".to_string());

    // Prefer mpv for minimal CPU/RAM hardware-decoded playback on Linux desktops
    let mpv = Command::new("mpv")
        .arg("--force-window=yes")
        .arg("--hwdec=auto-safe")
        .arg("--cache=yes")
        .arg("--demuxer-max-bytes=32M")
        .arg(format!("--title={label}"))
        .arg(clean_url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();

    if mpv.is_ok() {
        return Ok("mpv".to_string());
    }

    let vlc = Command::new("vlc")
        .arg(format!("--meta-title={label}"))
        .arg(clean_url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();

    if vlc.is_ok() {
        return Ok("vlc".to_string());
    }

    Err("Neither mpv nor vlc is installed. Install mpv for hardware-accelerated playback.".to_string())
}

#[tauri::command]
fn set_always_on_top(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    window
        .set_always_on_top(enabled)
        .map_err(|e| format!("Failed to update window mode: {e}"))
}

#[tauri::command]
fn clear_desktop_cache(sup: State<'_, Arc<ServerSupervisor>>) -> Result<(), String> {
    let addr = format!("127.0.0.1:{}", sup.port)
        .parse()
        .map_err(|e| format!("Invalid address: {e}"))?;
    let mut stream =
        TcpStream::connect_timeout(&addr, Duration::from_secs(2)).map_err(|e| e.to_string())?;
    let req = format!(
        "POST /api/admin/cache/clear HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        sup.port
    );
    stream.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    // Allow older Intel/NVIDIA/nouveau Linux desktops to bypass dmabuf glitches cleanly
    if std::env::var("FLASHSCORE_ECO_GPU").as_deref() == Ok("1") {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    let port = pick_free_port(3000);
    let supervisor = ServerSupervisor::new(port);
    let sup_for_events = Arc::clone(&supervisor);

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(Arc::clone(&supervisor))
        .invoke_handler(tauri::generate_handler![
            get_server_status,
            restart_local_server,
            open_external_url,
            open_in_external_player,
            set_always_on_top,
            clear_desktop_cache
        ])
        .setup(move |app| {
            // In production builds, launch and supervise the bundled local Express server
            if !cfg!(debug_assertions) {
                let (script, dist) = resolve_server_paths(app.handle());
                if let Ok(mut g) = supervisor.server_script.lock() {
                    *g = Some(script);
                }
                if let Ok(mut g) = supervisor.dist_dir.lock() {
                    *g = Some(dist);
                }
                match supervisor.spawn_once() {
                    Ok(child) => {
                        if let Ok(mut guard) = supervisor.child.lock() {
                            *guard = Some(child);
                        }
                        let _ = wait_for_health(supervisor.port, Duration::from_secs(6));
                    }
                    Err(e) => {
                        eprintln!("[tauri] {e}");
                        if let Ok(mut err) = supervisor.last_error.lock() {
                            *err = Some(e);
                        }
                    }
                }
                start_supervisor_thread(Arc::clone(&supervisor));

                if let Some(win) = app.get_webview_window("main") {
                    if let Ok(url) = supervisor.url.parse() {
                        let _ = win.navigate(url);
                    }
                }
            }
            Ok(())
        });

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building FlashScore Linux desktop app");

    let _ = WebviewUrl::default();

    app.run(move |_handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            sup_for_events.shutting_down.store(true, Ordering::SeqCst);
            sup_for_events.stop_child();
        }
    });
}
