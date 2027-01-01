//! Everything the window may ask for. The window sends a method name and its arguments; `Core` answers.
pub mod library;
pub mod mime;
pub mod oft;
pub mod plain;

use base64::Engine;
use library::{EXT, Library, safe_name};
use mime::Fields;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::{collections::HashMap, fs, path::{Path, PathBuf}, sync::Mutex};

pub type Error = Box<dyn std::error::Error + Send + Sync>;
pub type Result<T> = std::result::Result<T, Error>;

/// What only the desktop app can do: system dialogs, opening files, the window itself.
pub trait Host: Send + Sync {
    fn pick_files(&self, title: &str) -> Option<Vec<PathBuf>>;
    fn pick_folder(&self, title: &str, start: Option<&Path>) -> Option<PathBuf>;
    fn copy_image(&self, width: usize, height: usize, rgba: Vec<u8>) -> Result<()>;
    fn save_file(&self, name: &str) -> Option<PathBuf>;
    fn trash(&self, path: &Path) -> Result<()>;
    /// False when no app takes the file.
    fn open_mail(&self, path: &Path) -> bool;
    fn open_url(&self, url: &str);
    fn reveal(&self, path: &Path);
    fn allow_remote(&self, allow: bool);
    fn library_changed(&self, root: &Path);
    /// The name of the open template, for the title of the window.
    fn title(&self, name: &str);
    fn close(&self);
}

pub struct Core { pub library: Mutex<Library>, presets: Mutex<Library>, settings: Mutex<Value>, file: PathBuf, outbox: PathBuf, trashed: Mutex<Option<(String, Vec<u8>)>> }

/// The rules for the window. Pictures from the web load only after the person allows them for the open template.
pub fn policy(remote: bool) -> String {
    let web = if remote { " https: http:" } else { "" };
    format!("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:{web}; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost blob: data:; frame-src 'self' blob: data:; base-uri 'none'; form-action 'none'")
}

fn unique(dir: &Path, base: &str) -> PathBuf { let mut p = dir.join(base); let mut i = 2; while p.exists() { p = dir.join(format!("{base} {i}")); i += 1; } p }
fn base_name(p: &str) -> &str { p.rsplit('/').next().unwrap_or(p) }

impl Core {
    pub fn new(data: &Path, library: PathBuf, temp: &Path) -> Result<Core> {
        fs::create_dir_all(data)?;
        let file = data.join("settings.json");
        let mut settings = fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).filter(Value::is_object).unwrap_or(json!({}));
        if settings["library"].as_str().is_none_or(str::is_empty) { settings["library"] = json!(library); }
        let outbox = temp.join("email-template-manager");
        let _ = fs::remove_dir_all(&outbox);
        fs::create_dir_all(&outbox)?;
        let root = PathBuf::from(settings["library"].as_str().unwrap_or_default());
        let _ = fs::create_dir_all(&root);
        Ok(Core { library: Mutex::new(Library::new(root).keeping(&data.join("files.json"))), presets: Mutex::new(Library::new(data.join("Examples"))), settings: Mutex::new(settings), file, outbox, trashed: Mutex::new(None) })
    }
    pub fn root(&self) -> PathBuf { self.library.lock().unwrap().root.clone() }
    fn store(&self, s: &Value) -> Result<()> { library::write(&self.file, &serde_json::to_vec_pretty(s)?)?; Ok(()) }

    pub fn call(&self, host: &dyn Host, method: &str, args: Value) -> Result<Value> {
        fn arg<T: DeserializeOwned>(args: &Value, n: usize) -> Result<T> { Ok(serde_json::from_value(args[n].clone())?) }
        let text = |n: usize| args[n].as_str().ok_or("Text expected");
        let lib = || self.library.lock().unwrap_or_else(|e| e.into_inner());
        let presets = || self.presets.lock().unwrap_or_else(|e| e.into_inner());
        Ok(match method {
            "tree" => json!(lib().tree()?),
            "search" => json!(lib().search(text(0)?)),
            // Paths with a slash in front are files opened from elsewhere. Saving those keeps a draft, and "saveToFile" writes the file.
            "open" if text(0)?.starts_with('/') => json!(lib().open_outside(text(0)?)?),
            "open" => json!(lib().open(text(0)?)?),
            "save" if text(0)?.starts_with('/') => json!(lib().draft(text(0)?, &arg(&args, 1)?)?),
            "save" => json!(lib().save(text(0)?, &arg(&args, 1)?, arg(&args, 2)?)?),
            "openDialog" => match host.pick_files("Open") { Some(files) => { let mut lib = lib(); json!(files.iter().map(|f| lib.receive(f)).collect::<Result<Vec<_>>>()?) } None => json!([]) },
            "fileOf" => json!(lib().file_of(text(0)?)),
            // The file a template was opened or imported from. Without one, the person chooses where to save.
            "saveToFile" => {
                let (path, saved) = (text(0)?, lib().save_to_file(text(0)?, arg(&args, 1)?)?);
                match saved {
                    library::ToFile::Saved(f) => json!({ "path": path, "file": f }),
                    library::ToFile::Changed(f) => json!({ "path": path, "file": f, "changed": true }),
                    library::ToFile::Missing => match host.save_file(base_name(path)) { Some(f) => json!({ "path": lib().save_as(path, &f)?, "file": f }), None => Value::Null },
                }
            }
            "closeOpened" => { lib().close_opened(text(0)?)?; Value::Null }
            "create" => json!(lib().create(text(0)?, text(1)?)?),
            // The examples a person adds are templates in a folder beside the settings.
            "presets" => {
                let mut presets = presets();
                let list = presets.tree()?.templates;
                json!(list.into_iter().filter_map(|t| { let doc = presets.open(&t.path).ok()?.doc; Some(json!({ "path": t.path, "name": t.name, "subject": t.subject, "doc": doc })) }).collect::<Vec<_>>())
            }
            "addPreset" => { let data = lib().raw(text(0)?)?; json!(presets().put("", base_name(text(0)?).trim_end_matches(EXT), &data)?) }
            "removePreset" => { let path = text(0)?; if path.is_empty() { return Err("The examples folder stays".into()); } host.trash(&presets().abs(path)?)?; Value::Null }
            "createFromPreset" => { let data = presets().raw(text(0)?)?; json!(lib().put(text(1)?, text(2)?, &data)?) }
            "createFolder" => json!(lib().create_folder(text(0)?, text(1)?)?),
            "rename" => json!(lib().rename(text(0)?, text(1)?)?),
            "duplicate" => json!(lib().duplicate(text(0)?)?),
            "move" => json!(lib().relocate(text(0)?, text(1)?)?),
            "trash" => {
                let path = text(0)?;
                if path.is_empty() { return Err("The library itself stays".into()); }
                let full = lib().abs(path)?;
                let data = if full.is_file() { Some(fs::read(&full)?) } else { None };
                host.trash(&full)?;
                let undo = data.is_some();
                *self.trashed.lock().unwrap() = data.map(|d| (path.to_string(), d));
                json!({ "undo": undo })
            }
            "undoTrash" => match self.trashed.lock().unwrap().take() {
                Some((path, data)) => {
                    let full = lib().abs(&path)?;
                    if let Some(d) = full.parent() { fs::create_dir_all(d)?; }
                    if full.exists() { return Err("A template with this name exists".into()); }
                    library::write(&full, &data)?;
                    json!(path)
                }
                None => Value::Null,
            },
            "importDialog" => match host.pick_files("Import templates") { Some(files) => json!(lib().import_paths(&files, text(0)?)?), None => Value::Null },
            // Dropped files arrive as [path inside the drop, base64].
            "importData" => {
                let list: Vec<(String, String)> = arg(&args, 0)?;
                let files = list.into_iter().map(|(p, d)| Ok((p, base64::engine::general_purpose::STANDARD.decode(d)?, None))).collect::<Result<Vec<_>>>()?;
                json!(lib().import(files, text(1)?)?)
            }
            "read" => {
                let mut lib = lib();
                let paths = lib.within(&arg::<Vec<String>>(&args, 0)?)?;
                json!(paths.iter().map(|p| Ok((p, lib.mail(p)?.fields))).collect::<Result<Vec<_>>>()?)
            }
            "setFields" => json!(lib().set_fields(text(0)?, arg(&args, 1)?)?),
            "preview" => { let mail = mime::Mail { fields: arg(&args, 1)?, ..lib().mail(text(0)?)? }; json!(mime::to_doc(&mail)) }
            "openInOutlook" => {
                let mail = mime::Mail { fields: arg(&args, 1)?, ..lib().mail(text(0)?)? };
                let name = safe_name(base_name(text(0)?).trim_end_matches(EXT));
                let dir = unique(&self.outbox, &format!("m-{}", std::process::id()));
                fs::create_dir_all(&dir)?;
                let file = dir.join(format!("{}{}", if name.is_empty() { "Template" } else { &name }, if cfg!(target_os = "macos") { EXT } else { ".eml" }));
                fs::write(&file, mime::build(&mail))?;
                json!(if host.open_mail(&file) { "opened" } else { "missing" })
            }
            // `filled` holds the texts with placeholders filled in, by path; without it files are copied as they are.
            "exportItems" => {
                let (paths, filled): (Vec<String>, Option<HashMap<String, Fields>>) = (arg(&args, 0)?, arg(&args, 1)?);
                let list = lib().within(&paths)?;
                let kind = match args[2].as_str() { Some("eml") => ".eml", Some("oft") => ".oft", _ => EXT };
                let bytes = |p: &str| -> Result<Vec<u8>> {
                    let filled = filled.as_ref().and_then(|f| f.get(p));
                    if filled.is_none() && kind != ".oft" { return lib().raw(p); }
                    let mut mail = lib().mail(p)?;
                    if let Some(f) = filled { mail.fields = f.clone(); }
                    if kind == ".oft" { oft::build(&mail) } else { Ok(mime::build(&mail)) }
                };
                let renamed = |p: &str| format!("{}{kind}", if library::has_ext(p, EXT) { &p[..p.len() - EXT.len()] } else { p });
                if list.len() == 1 && paths[0] == list[0] {
                    let Some(to) = host.save_file(&renamed(base_name(&list[0]))) else { return Ok(Value::Null) };
                    fs::write(to, bytes(&list[0])?)?;
                } else {
                    let Some(dir) = host.pick_folder("Export templates to a folder", None) else { return Ok(Value::Null) };
                    // A new folder each time, so an export never overwrites files that are already there.
                    let from = if paths.len() == 1 { paths[0].as_str() } else { "" };
                    let out = unique(&dir, if from.is_empty() { "Outlook templates" } else { base_name(from) });
                    fs::create_dir_all(&out)?;
                    for p in &list {
                        let to = out.join(renamed(p.strip_prefix(from).unwrap_or(p).trim_start_matches('/')));
                        if let Some(d) = to.parent() { fs::create_dir_all(d)?; }
                        fs::write(to, bytes(p)?)?;
                    }
                }
                json!({ "count": list.len() })
            }
            "reveal" => { let full = lib().place(text(0)?)?; host.reveal(&full); Value::Null }
            "settings" => self.settings.lock().unwrap().clone(),
            "saveSettings" => {
                let mut s = args[0].clone();
                if !s.is_object() { return Err("Settings expected".into()); }
                let mut now = self.settings.lock().unwrap();
                s["library"] = now["library"].clone();
                self.store(&s)?;
                *now = s.clone();
                s
            }
            "chooseLibrary" => {
                let Some(dir) = host.pick_folder("Choose the library folder", Some(&self.root())) else { return Ok(Value::Null) };
                let mut now = self.settings.lock().unwrap();
                let mut s = now.clone();
                s["library"] = json!(dir);
                self.store(&s)?;
                *now = s.clone();
                lib().switch(&dir);
                host.library_changed(&dir);
                s
            }
            "saveImage" => {
                let data = base64::engine::general_purpose::STANDARD.decode(text(1)?)?;
                let Some(to) = host.save_file(&safe_name(text(0)?)) else { return Ok(json!(false)) };
                fs::write(to, data)?;
                json!(true)
            }
            "copyImage" => {
                let data = base64::engine::general_purpose::STANDARD.decode(text(0)?)?;
                let img = image::load_from_memory_with_format(&data, image::ImageFormat::Png)?.into_rgba8();
                host.copy_image(img.width() as usize, img.height() as usize, img.into_raw())?;
                Value::Null
            }
            "fonts" => {
                let mut db = fontdb::Database::new();
                db.load_system_fonts();
                let mut names: Vec<String> = db.faces().filter_map(|f| f.families.first().map(|n| n.0.clone())).filter(|n| !n.starts_with(['.', '@'])).collect();
                names.sort();
                names.dedup();
                json!(names)
            }
            "allowRemote" => { host.allow_remote(arg(&args, 0)?); Value::Null }
            "link" => { let url = text(0)?; let l = url.to_lowercase(); if ["https://", "http://", "mailto:"].iter().any(|s| l.starts_with(s)) { host.open_url(url); } Value::Null }
            "version" => json!(env!("CARGO_PKG_VERSION")),
            "title" => { host.title(text(0)?); Value::Null }
            "close" => { host.close(); Value::Null }
            _ => return Err("Not allowed".into()),
        })
    }
}
