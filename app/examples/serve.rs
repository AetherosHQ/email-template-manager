//! The same code behind a local web server, so the window can be tested in Safari's engine. Usage: serve <ui> <data> <library> <temp>
use etm::{Core, Host, Result, policy};
use serde_json::{Value, json};
use std::{path::{Path, PathBuf}, sync::{Arc, Mutex}};
use tiny_http::{Header, Response, Server};

/// Answers dialogs with what the test sends to /stub.
#[derive(Default)]
struct Stub(Mutex<(Value, bool)>);
impl Stub { fn path(&self, k: &str) -> Option<PathBuf> { self.0.lock().unwrap().0[k].as_str().map(PathBuf::from) } }
impl Host for Stub {
    fn pick_files(&self, _: &str) -> Option<Vec<PathBuf>> { self.path("files").map(|p| vec![p]) }
    fn pick_folder(&self, _: &str, _: Option<&Path>) -> Option<PathBuf> { self.path("folder") }
    fn save_file(&self, name: &str) -> Option<PathBuf> { self.path("folder").map(|p| p.join(name)) }
    fn copy_image(&self, width: usize, height: usize, rgba: Vec<u8>) -> Result<()> { if rgba.len() == width * height * 4 { Ok(()) } else { Err("size".into()) } }
    fn trash(&self, p: &Path) -> Result<()> { Ok(if p.is_dir() { std::fs::remove_dir_all(p)? } else { std::fs::remove_file(p)? }) }
    fn open_mail(&self, _: &Path) -> bool { true }
    fn open_url(&self, _: &str) {}
    fn reveal(&self, _: &Path) {}
    fn allow_remote(&self, allow: bool) { self.0.lock().unwrap().1 = allow; }
    fn library_changed(&self, _: &Path) {}
    fn title(&self, _: &str) {}
    fn close(&self) {}
}

fn main() -> Result<()> {
    let a: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let (core, stub, ui) = (Arc::new(Core::new(&a[1], a[2].clone(), &a[3])?), Arc::new(Stub::default()), a[0].clone());
    let server = Server::http("127.0.0.1:0")?;
    println!("{}", server.server_addr().to_ip().unwrap().port());
    for mut req in server.incoming_requests() {
        let (core, stub, ui) = (core.clone(), stub.clone(), ui.clone());
        std::thread::spawn(move || {
            let head = |k: &str, v: &str| Header::from_bytes(k, v).unwrap();
            let url = req.url().split('?').next().unwrap().to_string();
            if req.method().as_str() == "POST" {
                let mut b = String::new();
                req.as_reader().read_to_string(&mut b).unwrap();
                let v: Value = serde_json::from_str(&b).unwrap();
                if url == "/stub" { stub.0.lock().unwrap().0 = v; let _ = req.respond(Response::empty(204)); return; }
                let r = core.call(&*stub, v["method"].as_str().unwrap(), v["args"].clone());
                let _ = req.respond(Response::from_string(match r { Ok(v) => json!({ "ok": v }), Err(e) => json!({ "error": e.to_string() }) }.to_string()));
                return;
            }
            let file = ui.join(if url == "/" { "index.html" } else { &url[1..] });
            let kind = match file.extension().and_then(|e| e.to_str()) { Some("html") => "text/html", Some("js") => "text/javascript", Some("css") => "text/css", Some("woff2") => "font/woff2", Some("png") => "image/png", _ => "application/json" };
            let _ = match std::fs::read(&file) { Ok(d) => req.respond(Response::from_data(d).with_header(head("Content-Type", kind)).with_header(head("Content-Security-Policy", &policy(stub.0.lock().unwrap().1)))), Err(_) => req.respond(Response::empty(404)) };
        });
    }
    Ok(())
}
