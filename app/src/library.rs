//! The library is a normal folder of `.emltpl` files. Paths handed in and out are relative and use forward slashes.
use crate::mime::{self, Doc, Edit, Fields, Mail};
use crate::Result;
use serde::Serialize;
use std::{collections::HashMap, fs, path::{Component, Path, PathBuf}, time::UNIX_EPOCH};
use unicode_normalization::UnicodeNormalization;

pub const EXT: &str = ".emltpl";

pub fn has_ext(name: &str, ext: &str) -> bool { name.len() > ext.len() && name.is_char_boundary(name.len() - ext.len()) && name[name.len() - ext.len()..].eq_ignore_ascii_case(ext) }
fn is_template(name: &str) -> bool { has_ext(name, EXT) && !name.starts_with('.') }
fn stem(name: &str) -> &str { if has_ext(name, EXT) { &name[..name.len() - EXT.len()] } else { name } }
fn file_name(p: &Path) -> String { p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default() }

/// A name that is valid on both macOS and Windows.
pub fn safe_name(name: &str) -> String {
    let clean: String = name.nfc().map(|c| if c.is_control() || "\\/:*?\"<>|".contains(c) { ' ' } else { c }).collect();
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let clean: String = clean.trim_start_matches('.').trim_end_matches(['.', ' ']).chars().take(120).collect();
    let clean = clean.trim();
    let low = clean.to_lowercase();
    let port = low.len() == 4 && (low.starts_with("com") || low.starts_with("lpt")) && low.ends_with(|c: char| c.is_ascii_digit());
    if port || ["con", "prn", "aux", "nul"].contains(&low.as_str()) { format!("{clean}_") } else { clean.into() }
}
fn named(name: &str, fallback: &str) -> String { Some(safe_name(name)).filter(|n| !n.is_empty()).unwrap_or(fallback.into()) }

#[derive(Serialize)]
pub struct Info { pub path: String, pub name: String, pub folder: String, pub subject: String, pub mtime: u64, pub size: u64 }
#[derive(Serialize)]
pub struct Tree { pub root: PathBuf, pub folders: Vec<String>, pub templates: Vec<Info> }
#[derive(Serialize)]
pub struct Opened { pub doc: Doc, pub mtime: u64 }
#[derive(Serialize)]
pub struct Saved { path: String, mtime: u64, size: usize }
#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Imported { pub added: Vec<String>, pub skipped: Vec<String> }

pub struct Library { pub root: PathBuf, cache: HashMap<String, (u64, String, String)> }

fn mtime(m: &fs::Metadata) -> u64 { m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64) }
fn free(dir: &Path, name: &str, ext: &str) -> PathBuf {
    let mut full = dir.join(format!("{name}{ext}"));
    let mut i = 2;
    while full.exists() { full = dir.join(format!("{name} {i}{ext}")); i += 1; }
    full
}
/// Write beside the target, then swap, so an interrupted save never damages a template.
pub fn write(full: &Path, data: &[u8]) -> Result<u64> {
    let tmp = full.with_file_name(format!(".{}.{}.tmp", file_name(full), std::process::id()));
    if let Err(e) = fs::write(&tmp, data).and_then(|_| fs::rename(&tmp, full)) { let _ = fs::remove_file(&tmp); return Err(e.into()); }
    Ok(mtime(&fs::metadata(full)?))
}

impl Library {
    pub fn new(root: impl Into<PathBuf>) -> Self { Library { root: root.into(), cache: HashMap::new() } }

    pub fn abs(&self, rel: &str) -> Result<PathBuf> {
        let p = Path::new(rel);
        if p.components().all(|c| matches!(c, Component::Normal(_))) { Ok(self.root.join(p)) } else { Err("Outside the library".into()) }
    }
    fn rel(&self, full: &Path) -> String { full.strip_prefix(&self.root).unwrap_or(full).components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/") }

    pub fn tree(&mut self) -> Result<Tree> {
        fs::create_dir_all(&self.root)?;
        let mut t = Tree { root: self.root.clone(), folders: vec![], templates: vec![] };
        let mut dirs = vec![self.root.clone()];
        while let Some(dir) = dirs.pop() {
            let Ok(entries) = fs::read_dir(&dir) else { if dir == self.root { return Err("The library folder cannot be read".into()); } continue };
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                let (Ok(kind), full) = (e.file_type(), e.path()) else { continue };
                if kind.is_dir() && !name.starts_with('.') { t.folders.push(self.rel(&full)); dirs.push(full); }
                else if kind.is_file() && is_template(&name) {
                    let Ok(m) = e.metadata() else { continue };
                    let (path, at) = (self.rel(&full), mtime(&m));
                    if self.cache.get(&path).is_none_or(|c| c.0 != at) {
                        let Ok(raw) = fs::read(&full) else { continue };
                        let mail = mime::parse(&raw).fields;
                        let text = format!("{}\n{}", mail.subject, mime::to_text(&mail.html)).to_lowercase();
                        self.cache.insert(path.clone(), (at, mail.subject, text));
                    }
                    t.templates.push(Info { name: stem(&name).into(), folder: path.rsplit_once('/').map_or("", |x| x.0).into(), subject: self.cache[&path].1.clone(), mtime: at, size: m.len(), path });
                }
            }
        }
        let seen: std::collections::HashSet<&str> = t.templates.iter().map(|t| t.path.as_str()).collect();
        self.cache.retain(|k, _| seen.contains(k.as_str()));
        Ok(t)
    }

    /// Templates whose name, subject or text holds every word.
    pub fn search(&self, query: &str) -> Vec<&String> {
        let query = query.to_lowercase();
        let words: Vec<&str> = query.split_whitespace().collect();
        self.cache.iter().filter(|(p, c)| { let name = stem(p.rsplit('/').next().unwrap_or(p)).to_lowercase(); words.iter().all(|w| c.2.contains(w) || name.contains(w)) }).map(|(p, _)| p).collect()
    }

    /// The templates named, or inside the folders named. An empty path stands for the whole library.
    pub fn within(&mut self, paths: &[String]) -> Result<Vec<String>> {
        Ok(self.tree()?.templates.into_iter().map(|t| t.path).filter(|t| paths.iter().any(|p| p.is_empty() || t == p || t.strip_prefix(p.as_str()).is_some_and(|r| r.starts_with('/')))).collect())
    }
    pub fn raw(&self, rel: &str) -> Result<Vec<u8>> { Ok(fs::read(self.abs(rel)?)?) }
    pub fn mail(&self, rel: &str) -> Result<Mail> { Ok(mime::parse(&self.raw(rel)?)) }
    pub fn set_fields(&self, rel: &str, fields: Fields) -> Result<u64> { let mail = Mail { fields, ..self.mail(rel)? }; write(&self.abs(rel)?, &mime::build(&mail)) }

    pub fn open(&self, rel: &str) -> Result<Opened> {
        let at = mtime(&fs::metadata(self.abs(rel)?)?);
        Ok(Opened { doc: mime::to_doc(&self.mail(rel)?), mtime: at })
    }
    /// Save an edit. When the file changed on disk since it was opened, the edit goes to a copy instead.
    pub fn save(&self, rel: &str, edit: &Edit, opened: u64) -> Result<Saved> {
        let mut full = self.abs(rel)?;
        let meta = fs::metadata(&full).ok();
        let mail = if meta.is_some() { self.mail(rel)? } else { Mail::default() };
        let dir = full.parent().unwrap_or(&self.root).to_path_buf();
        if meta.is_some_and(|m| mtime(&m) != opened) { full = free(&dir, &format!("{} (my edits)", stem(&file_name(&full))), EXT); }
        fs::create_dir_all(&dir)?;
        let data = mime::build(&mime::apply(mail, edit));
        Ok(Saved { mtime: write(&full, &data)?, path: self.rel(&full), size: data.len() })
    }
    pub fn create(&self, folder: &str, name: &str) -> Result<String> { self.put(folder, name, &mime::build(&Mail::default())) }
    /// A new template with this content, under a free name.
    pub fn put(&self, folder: &str, name: &str, data: &[u8]) -> Result<String> {
        let dir = self.abs(folder)?;
        fs::create_dir_all(&dir)?;
        let full = free(&dir, &named(name, "Untitled"), EXT);
        write(&full, data)?;
        Ok(self.rel(&full))
    }
    pub fn create_folder(&self, parent: &str, name: &str) -> Result<String> {
        let full = free(&self.abs(parent)?, &named(name, "New folder"), "");
        fs::create_dir_all(&full)?;
        Ok(self.rel(&full))
    }
    pub fn rename(&self, rel: &str, name: &str) -> Result<String> {
        let full = self.abs(rel)?;
        let old = file_name(&full);
        let ext = if is_template(&old) && full.is_file() { EXT } else { "" };
        let clean = safe_name(name);
        if clean.is_empty() || format!("{clean}{ext}") == old { return Ok(rel.into()); }
        // A change of capitals only is the same file on macOS and Windows.
        let to = if format!("{clean}{ext}").to_lowercase() == old.to_lowercase() { full.with_file_name(format!("{clean}{ext}")) } else { free(full.parent().unwrap_or(&self.root), &clean, ext) };
        fs::rename(&full, &to)?;
        Ok(self.rel(&to))
    }
    pub fn duplicate(&self, rel: &str) -> Result<String> {
        let full = self.abs(rel)?;
        let to = free(full.parent().unwrap_or(&self.root), &format!("{} copy", stem(&file_name(&full))), EXT);
        fs::write(&to, fs::read(&full)?)?;
        Ok(self.rel(&to))
    }
    pub fn relocate(&self, rel: &str, folder: &str) -> Result<String> {
        let (full, dir) = (self.abs(rel)?, self.abs(folder)?);
        if full.parent() == Some(&dir) { return Ok(rel.into()); }
        if dir.starts_with(&full) { return Err("A folder cannot move into itself".into()); }
        let name = file_name(&full);
        let to = if full.is_file() { free(&dir, stem(&name), EXT) } else { free(&dir, &name, "") };
        fs::rename(&full, &to)?;
        Ok(self.rel(&to))
    }

    /// Bring in files given as (path inside the drop, contents). Folders keep their structure.
    pub fn import(&self, files: Vec<(String, Vec<u8>)>, folder: &str) -> Result<Imported> {
        let base = self.abs(folder)?;
        let mut tops: HashMap<String, PathBuf> = HashMap::new();
        let mut done = Imported::default();
        for (path, data) in files {
            let mut names: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
            let Some(name) = names.pop() else { continue };
            if !(has_ext(name, EXT) || has_ext(name, ".eml")) || name.starts_with('.') { if !name.starts_with('.') { done.skipped.push(name.into()); } continue; }
            let mut dir = base.clone();
            for (i, n) in names.iter().enumerate() {
                let n = named(n, "Folder");
                dir = if i == 0 { tops.entry(names[0].into()).or_insert_with(|| free(&dir, &n, "")).clone() } else { dir.join(n) };
            }
            fs::create_dir_all(&dir)?;
            let to = free(&dir, &named(name.rsplit_once('.').map_or(name, |x| x.0), "Untitled"), EXT);
            write(&to, &if has_ext(name, EXT) { data } else { mime::build(&mime::parse(&data)) })?;
            done.added.push(self.rel(&to));
        }
        done.added.sort();
        Ok(done)
    }
    /// The same for files and folders on disk.
    pub fn import_paths(&self, sources: &[PathBuf], folder: &str) -> Result<Imported> {
        fn walk(p: &Path, inside: &str, root: &Path, out: &mut Vec<(String, Vec<u8>)>) -> Result<()> {
            let name = file_name(p);
            let path = if inside.is_empty() { name.clone() } else { format!("{inside}/{name}") };
            if p.is_dir() {
                if root.starts_with(p) { out.push((path, vec![])); return Ok(()); }
                let mut entries: Vec<_> = fs::read_dir(p)?.flatten().map(|e| e.path()).collect();
                entries.sort();
                for e in entries { if !file_name(&e).starts_with('.') { walk(&e, &path, root, out)?; } }
            } else { let data = if has_ext(&name, EXT) || has_ext(&name, ".eml") { fs::read(p)? } else { vec![] }; out.push((path, data)); }
            Ok(())
        }
        let mut files = vec![];
        for s in sources { walk(s, "", &self.root, &mut files)?; }
        self.import(files, folder)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn dir() -> PathBuf {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let d = std::env::temp_dir().join(format!("etm-test-{}-{}", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn edit(body: &str, subject: &str) -> Edit { Edit { subject: subject.into(), to: String::new(), cc: String::new(), bcc: String::new(), body: body.into() } }

    #[test]
    fn create_save_search_rename_duplicate_move() {
        let mut lib = Library::new(dir());
        let f = lib.create_folder("", "Invoices").unwrap();
        let sub = lib.create_folder(&f, "Reminders").unwrap();
        assert_eq!(sub, "Invoices/Reminders");
        let p = lib.create(&f, "Sent: 1/2").unwrap();
        assert_eq!(p, "Invoices/Sent 1 2.emltpl");
        assert_eq!(lib.create(&f, "Sent: 1/2").unwrap(), "Invoices/Sent 1 2 2.emltpl");
        let at = lib.open(&p).unwrap().mtime;
        lib.save(&p, &edit("<p>Gentile cliente</p>", "Fattura"), at).unwrap();
        lib.tree().unwrap();
        assert_eq!(lib.search("FATTURA gentile"), [&p]);
        assert!(lib.search("nothing").is_empty());
        let p = lib.rename(&p, "sent 1 2").unwrap();
        assert_eq!(p, "Invoices/sent 1 2.emltpl");
        assert_eq!(lib.duplicate(&p).unwrap(), "Invoices/sent 1 2 copy.emltpl");
        assert_eq!(lib.relocate(&p, &sub).unwrap(), "Invoices/Reminders/sent 1 2.emltpl");
        assert_eq!(lib.relocate(&f, "").unwrap(), f);
        assert!(lib.relocate(&f, &sub).is_err());
        let t = lib.tree().unwrap();
        assert_eq!((t.folders.len(), t.templates.len()), (2, 3));
        assert_eq!(lib.within(&["Invoices/Rem".into()]).unwrap().len(), 0);
        assert_eq!(lib.within(&[sub]).unwrap().len(), 1);
    }
    #[test]
    fn a_file_changed_elsewhere_is_kept() {
        let lib = Library::new(dir());
        let p = lib.create("", "A").unwrap();
        let at = lib.open(&p).unwrap().mtime;
        fs::write(lib.abs(&p).unwrap(), "Subject: other\r\nContent-Type: text/html\r\n\r\n<p>other</p>").unwrap();
        assert_eq!(lib.save(&p, &edit("<p>mine</p>", ""), at.wrapping_sub(5)).unwrap().path, "A (my edits).emltpl");
        assert!(String::from_utf8(lib.raw(&p).unwrap()).unwrap().contains("other"));
    }
    #[test]
    fn import_keeps_structure_and_bytes() {
        let src = dir();
        fs::create_dir_all(src.join("Pack/Deep")).unwrap();
        let raw = "Subject: x\nX-Unsent: 1\nContent-Type: text/html\n\n<p>x</p>";
        fs::write(src.join("Pack/Deep/x.emltpl"), raw).unwrap();
        fs::write(src.join("Pack/notes.txt"), "n").unwrap();
        let lib = Library::new(dir());
        let one = |a: &str| Imported { added: vec![a.into()], skipped: vec!["notes.txt".into()] };
        assert_eq!(lib.import_paths(&[src.join("Pack")], "").unwrap(), one("Pack/Deep/x.emltpl"));
        assert_eq!(lib.import_paths(&[src.join("Pack")], "").unwrap(), one("Pack 2/Deep/x.emltpl"));
        assert_eq!(lib.raw("Pack/Deep/x.emltpl").unwrap(), raw.as_bytes());
        assert_eq!(lib.import_paths(&[lib.root.clone()], "").unwrap().added.len(), 0);
        assert_eq!(lib.import(vec![("../../y.eml".into(), raw.into())], "").unwrap().added, ["Folder/Folder/y.emltpl"]);
    }
    #[test]
    fn paths_stay_inside_and_no_temporary_files_remain() {
        let lib = Library::new(dir());
        for p in ["../x", "/etc", "a/../../b", "./x"] { assert!(lib.abs(p).is_err(), "{p}"); }
        lib.create("", "A").unwrap();
        assert_eq!(fs::read_dir(&lib.root).unwrap().count(), 1);
        assert_eq!(safe_name("  ..a/b:c. "), "a b c");
        assert_eq!(safe_name("CON"), "CON_");
    }
}
