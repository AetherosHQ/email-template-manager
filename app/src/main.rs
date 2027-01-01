#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! The desktop window around `etm`: menus, dialogs, opening files and watching the library folder.
use etm::{Core, Host, Result, library::has_ext, policy};
use notify::{RecursiveMode, Watcher};
use serde_json::{Value, json};
use std::{path::{Path, PathBuf}, sync::{Mutex, OnceLock, atomic::{AtomicBool, Ordering}, mpsc}, time::Duration};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, http::{HeaderValue, header::CONTENT_SECURITY_POLICY}, menu::{Menu, MenuItem, PredefinedMenuItem, Submenu}};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const NAME: &str = "Email Template Manager";

struct Desktop { app: AppHandle, remote: AtomicBool, ready: AtomicBool, watcher: Mutex<Option<notify::RecommendedWatcher>>, zoom: Mutex<f64> }

impl Desktop {
    fn window(&self) -> Option<WebviewWindow> { self.app.get_webview_window("main") }
    /// Tell the page something: ("command", id), ("changed", "") or ("closing", "").
    fn tell(&self, event: &str, arg: &str) { if let Some(w) = self.window() { let _ = w.eval(format!("window.dispatchEvent(new CustomEvent('native', {{ detail: {} }}))", json!([event, arg]))); } }
    fn test() -> bool { std::env::var_os("TM_TEST").is_some() }
    /// The automated test names a file with the answers to the system dialogs.
    fn stub(key: &str) -> Option<PathBuf> { serde_json::from_slice::<Value>(&std::fs::read(std::env::var_os("TM_TEST")?).ok()?).ok()?[key].as_str().map(PathBuf::from) }
}
fn paths(list: Vec<tauri_plugin_dialog::FilePath>) -> Vec<PathBuf> { list.into_iter().filter_map(|f| f.into_path().ok()).collect() }

impl Host for Desktop {
    fn pick_files(&self, title: &str) -> Option<Vec<PathBuf>> { if Self::test() { return Self::stub("files").map(|p| vec![p]); } self.app.dialog().file().set_title(title).add_filter("Email templates", &["emltpl", "eml"]).blocking_pick_files().map(paths) }
    fn pick_folder(&self, title: &str, start: Option<&Path>) -> Option<PathBuf> {
        if Self::test() { return Self::stub("folder"); }
        let mut d = self.app.dialog().file().set_title(title).set_can_create_directories(true);
        if let Some(s) = start { d = d.set_directory(s); }
        d.blocking_pick_folder()?.into_path().ok()
    }
    fn save_file(&self, name: &str) -> Option<PathBuf> { if Self::test() { return Self::stub("folder").map(|p| p.join(name)); } let ext = name.rsplit('.').next().unwrap_or_default(); let template = ["emltpl", "eml", "oft"].contains(&ext); self.app.dialog().file().set_title(if template { "Save template" } else { "Save image" }).set_file_name(name).add_filter(if template { "Email template" } else { "Image" }, &[ext]).blocking_save_file()?.into_path().ok() }
    fn copy_image(&self, width: usize, height: usize, rgba: Vec<u8>) -> Result<()> { Ok(arboard::Clipboard::new()?.set_image(arboard::ImageData { width, height, bytes: rgba.into() })?) }
    fn trash(&self, path: &Path) -> Result<()> {
        #[allow(unused_mut)]
        let mut t = trash::TrashContext::new();
        #[cfg(target_os = "macos")]
        { use trash::macos::{DeleteMethod, TrashContextExtMacos}; t.set_delete_method(DeleteMethod::NsFileManager); }
        Ok(t.delete(path)?)
    }
    fn open_mail(&self, path: &Path) -> bool {
        if Self::test() { return true; } // the automated test reads the file instead
        // macOS names Outlook itself. Windows hands the file to the app that opens mail files.
        #[cfg(target_os = "macos")]
        return std::process::Command::new("/usr/bin/open").args(["-b", "com.microsoft.Outlook"]).arg(path).status().is_ok_and(|s| s.success());
        #[cfg(not(target_os = "macos"))]
        return self.app.opener().open_path(path.to_string_lossy(), None::<&str>).is_ok();
    }
    fn open_url(&self, url: &str) { let _ = self.app.opener().open_url(url, None::<&str>); }
    fn reveal(&self, path: &Path) { let _ = self.app.opener().reveal_item_in_dir(path); }
    fn allow_remote(&self, allow: bool) { self.remote.store(allow, Ordering::Relaxed); }
    fn library_changed(&self, root: &Path) {
        let (tx, rx) = mpsc::channel::<()>();
        let app = self.app.clone();
        std::thread::spawn(move || while rx.recv().is_ok() {
            while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
            app.state::<Desktop>().tell("changed", "");
        });
        let w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
            if e.is_ok_and(|e| !e.kind.is_access() && (e.paths.is_empty() || e.paths.iter().any(|p| p.extension().is_none_or(|x| x != "tmp")))) { let _ = tx.send(()); }
        });
        *self.watcher.lock().unwrap() = w.ok().and_then(|mut w| w.watch(root, RecursiveMode::Recursive).ok().map(|_| w));
    }
    fn title(&self, name: &str) { if let Some(w) = self.window() { let _ = w.set_title(&if name.is_empty() { NAME.into() } else { format!("{name} - {NAME}") }); } }
    fn close(&self) { self.app.exit(0); }
}

fn core() -> &'static OnceLock<Core> { static CORE: OnceLock<Core> = OnceLock::new(); &CORE }

/// The single door between the page and the system.
#[tauri::command]
async fn api(app: AppHandle, method: String, args: Value) -> std::result::Result<Value, String> {
    let run = move || {
        let desktop = app.state::<Desktop>();
        if method == "ready" { desktop.ready.store(true, Ordering::Relaxed); if let Some(w) = desktop.window() { let _ = w.show(); } open_waiting(&desktop); return Ok(Value::Null); }
        core().get().ok_or("Starting")?.call(&*desktop, &method, args)
    };
    tauri::async_runtime::spawn_blocking(run).await.map_err(|e| e.to_string())?.map_err(|e: etm::Error| e.to_string())
}

/// Files opened with the app. macOS hands them over before the window exists, so they wait here until the page is ready.
static WAITING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
fn open_waiting(d: &Desktop) {
    let Some(core) = core().get().filter(|_| d.ready.load(Ordering::Relaxed)) else { return };
    let files: Vec<PathBuf> = std::mem::take(&mut *WAITING.lock().unwrap());
    if files.is_empty() { return; }
    let mut library = core.library.lock().unwrap();
    let last = files.iter().filter_map(|f| library.receive(f).inspect_err(|e| eprintln!("{}: {e}", f.display())).ok()).last();
    d.tell("command", &last.map_or("unreadable".into(), |p| format!("received:{p}")));
}
fn receive(app: &AppHandle, files: impl IntoIterator<Item = PathBuf>) {
    WAITING.lock().unwrap().extend(files.into_iter().filter(|p| { let n = p.to_string_lossy(); has_ext(&n, ".emltpl") || has_ext(&n, ".eml") }));
    if let Some(d) = app.try_state::<Desktop>() { open_waiting(&d); }
}

fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let mac = cfg!(target_os = "macos");
    let item = |label: &str, id: &str, keys: &str| MenuItem::with_id(app, id, label, true, Some(keys).filter(|k| !k.is_empty()));
    let line = || PredefinedMenuItem::separator(app);
    let file = Submenu::with_items(app, "File", true, &[
        &item("New template", "new", "CmdOrCtrl+N")?, &item("New folder", "new-folder", "CmdOrCtrl+Shift+N")?, &item("Open…", "open", "CmdOrCtrl+O")?, &item("Save to File", "save", "CmdOrCtrl+S")?, &line()?,
        &item("Import…", "import", "CmdOrCtrl+Shift+I")?, &item("Export…", "export", "CmdOrCtrl+Shift+E")?, &line()?,
        &item("Preview", "preview", "CmdOrCtrl+P")?, &item("Open in Outlook", "outlook", "CmdOrCtrl+Enter")?, &line()?])?;
    if mac { file.append(&PredefinedMenuItem::close_window(app, None)?)?; } else { file.append(&item("Settings…", "settings", "Ctrl+,")?)?; file.append(&item("Exit", "quit", "")?)?; }
    let edit = Submenu::with_items(app, "Edit", true, &[&item("Undo", "undo", "CmdOrCtrl+Z")?, &item("Redo", "redo", if mac { "Cmd+Shift+Z" } else { "Ctrl+Y" })?, &line()?,
        &PredefinedMenuItem::cut(app, None)?, &PredefinedMenuItem::copy(app, None)?, &PredefinedMenuItem::paste(app, None)?, &PredefinedMenuItem::select_all(app, None)?, &line()?, &item("Search templates", "search", "CmdOrCtrl+F")?])?;
    let insert = Submenu::with_items(app, "Insert", true, &[&item("Placeholder…", "placeholder", "CmdOrCtrl+Shift+P")?, &item("Image…", "image", "")?, &item("Link…", "link", "CmdOrCtrl+K")?, &item("Table…", "table", "")?])?;
    let view = Submenu::with_items(app, "View", true, &[&item("HTML view", "source", "CmdOrCtrl+Alt+U")?, &item("Placeholder values", "values", "")?, &line()?, &item("Actual size", "zoom:0", "CmdOrCtrl+0")?, &item("Zoom in", "zoom:1", "CmdOrCtrl+=")?, &item("Zoom out", "zoom:-1", "CmdOrCtrl+-")?])?;
    let about = item(&format!("About {NAME}"), "about", "")?;
    if !mac { return Menu::with_items(app, &[&file, &edit, &insert, &view, &Submenu::with_items(app, "Help", true, &[&about])?]); }
    let own = Submenu::with_items(app, NAME, true, &[&about, &line()?, &item("Settings…", "settings", "Cmd+,")?, &line()?, &PredefinedMenuItem::services(app, None)?, &line()?,
        &PredefinedMenuItem::hide(app, None)?, &PredefinedMenuItem::hide_others(app, None)?, &PredefinedMenuItem::show_all(app, None)?, &line()?, &item(&format!("Quit {NAME}"), "quit", "Cmd+Q")?])?;
    let window = Submenu::with_items(app, "Window", true, &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?, &PredefinedMenuItem::fullscreen(app, None)?])?;
    Menu::with_items(app, &[&own, &file, &edit, &insert, &view, &window])
}
fn on_menu(app: &AppHandle, id: &str) {
    let d = app.state::<Desktop>();
    if let Some(step) = id.strip_prefix("zoom:") {
        let mut z = d.zoom.lock().unwrap();
        *z = match step { "1" => (*z + 0.1).min(2.0), "-1" => (*z - 0.1).max(0.6), _ => 1.0 };
        if let Some(w) = d.window() { let _ = w.set_zoom(*z); }
    } else if id == "quit" { leave(app); } else { d.tell("command", id); }
}
/// Give the page a moment to write the last edits; it answers with "close".
fn leave(app: &AppHandle) {
    app.state::<Desktop>().tell("closing", "");
    let app = app.clone();
    std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(4)); app.exit(0); });
}

fn setup(app: &AppHandle) -> Result<()> {
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let data = match env("TM_USER_DATA") { Some(d) => d, None => app.path().app_data_dir()?.with_file_name(NAME) };
    let library = match env("TM_LIBRARY") { Some(d) => d, None => app.path().document_dir()?.join("Outlook Templates") };
    let core = core().get_or_init(|| Core::new(&data, library, &std::env::temp_dir()).expect("the settings folder can be written"));
    app.manage(Desktop { app: app.clone(), remote: false.into(), ready: false.into(), watcher: Mutex::default(), zoom: Mutex::new(1.0) });
    receive(app, std::env::args_os().skip(1).map(PathBuf::from));
    let handle = app.clone();
    let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).title(NAME).inner_size(1360.0, 860.0).min_inner_size(980.0, 600.0).visible(false)
        .disable_drag_drop_handler().background_color(tauri::window::Color(6, 6, 9, 255)).devtools(cfg!(debug_assertions))
        .on_navigation(|u| u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost") || u.scheme() == "about")
        .on_web_resource_request(move |_, res| { if let Ok(v) = HeaderValue::from_str(&policy(handle.state::<Desktop>().remote.load(Ordering::Relaxed))) { res.headers_mut().insert(CONTENT_SECURITY_POLICY, v); } });
    #[cfg(target_os = "macos")]
    let w = w.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true).traffic_light_position(tauri::LogicalPosition::new(18.0, 26.0));
    // The automated test drives the window through this port.
    #[cfg(windows)]
    let w = match std::env::var("TM_PORT") { Ok(port) if Desktop::test() => w.additional_browser_args(&format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}")), _ => w };
    let w = w.build()?;
    let handle = app.clone();
    w.on_window_event(move |e| if let WindowEvent::CloseRequested { api, .. } = e { api.prevent_close(); leave(&handle); });
    app.state::<Desktop>().library_changed(&core.root());
    #[cfg(feature = "probe")]
    if let Some(js) = env("TM_PROBE") { let w = w.clone(); std::thread::spawn(move || loop { std::thread::sleep(Duration::from_secs(1)); let _ = w.eval(std::fs::read_to_string(&js).unwrap_or_default()); }); }
    Ok(())
}

fn main() {
    let mut b = tauri::Builder::default();
    if !Desktop::test() { b = b.plugin(tauri_plugin_single_instance::init(|app, args, _| { if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.set_focus(); } receive(app, args.into_iter().skip(1).map(PathBuf::from)); })); }
    b.plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_opener::init()).menu(menu).on_menu_event(|app, e| on_menu(app, e.id().as_ref()))
        .invoke_handler(tauri::generate_handler![api]).setup(|app| setup(app.handle()).map_err(|e| e as Box<dyn std::error::Error>))
        .build(tauri::generate_context!()).expect("the app can start")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event { receive(_app, urls.into_iter().filter_map(|u| u.to_file_path().ok())); }
        });
}
