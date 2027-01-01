//! The library is a normal folder of `.emltpl` files. Paths handed in and out are relative and use forward slashes.
use crate::mime::{self, Doc, Edit, Fields, Mail};
use crate::Result;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::{cell::RefCell, collections::{BTreeMap, HashMap}, fs, path::{Component, Path, PathBuf}, time::UNIX_EPOCH};
use unicode_normalization::UnicodeNormalization;

pub const EXT: &str = ".emltpl";

pub fn has_ext(name: &str, ext: &str) -> bool { name.len() > ext.len() && name.is_char_boundary(name.len() - ext.len()) && name[name.len() - ext.len()..].eq_ignore_ascii_case(ext) }
fn is_template(name: &str) -> bool { has_ext(name, EXT) && !name.starts_with('.') }
fn stem(name: &str) -> &str { if has_ext(name, EXT) { &name[..name.len() - EXT.len()] } else { name } }
fn file_name(p: &Path) -> String { p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default() }

/// The full path, without links, and without the \\?\ that Windows puts in front and other apps do not take.
fn real(p: &Path) -> std::io::Result<PathBuf> {
    let full = p.canonicalize()?;
    Ok(full.to_str().and_then(|s| s.strip_prefix(r"\\?\")).filter(|s| !s.starts_with("UNC")).map(PathBuf::from).unwrap_or(full))
}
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
pub struct Tree { pub root: PathBuf, pub folders: Vec<String>, pub templates: Vec<Info>, pub opened: Vec<OpenFile> }
/// A file the person opened from elsewhere, as the window lists it.
#[derive(Serialize)]
pub struct OpenFile { pub path: String, pub name: String, pub file: PathBuf, pub subject: String, pub size: usize, pub unsaved: bool }
#[derive(Serialize)]
pub struct Opened { pub doc: Doc, pub mtime: u64 }
#[derive(Serialize)]
pub struct Saved { path: String, mtime: u64, size: usize }
#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Imported { pub added: Vec<String>, pub skipped: Vec<String> }

/// A file outside the library. Edits wait in `draft` until the person saves, and only then the file changes.
#[derive(Serialize, Deserialize)]
struct Outside { file: PathBuf, draft: Option<String>, mtime: u64 }

/// The file a template was imported from or last saved to, and its time then.
#[derive(Serialize, Deserialize, Clone)]
struct Origin { file: PathBuf, mtime: u64 }
/// What the app remembers about files outside the library.
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Memory { opened: Vec<Outside>, origins: BTreeMap<PathBuf, Origin> }
#[derive(Debug, PartialEq)]
pub enum ToFile { Saved(PathBuf), /// Another app changed the file.
    Changed(PathBuf), /// There is no file yet, or it is gone.
    Missing }

/// Paths that start with a slash, such as `/0/Offer.emltpl`, stand for the files in `outside`.
pub struct Library { pub root: PathBuf, cache: HashMap<String, (u64, String, String)>, outside: BTreeMap<usize, Outside>, origins: RefCell<BTreeMap<PathBuf, Origin>>, memory: Option<PathBuf> }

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
    pub fn new(root: impl Into<PathBuf>) -> Self { Library { root: root.into(), cache: HashMap::new(), outside: BTreeMap::new(), origins: RefCell::default(), memory: None } }
    /// Remember unsaved edits of opened files and where templates came from, and bring back those of last time.
    pub fn keeping(mut self, file: &Path) -> Self {
        let old: Memory = fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        self.outside = old.opened.into_iter().enumerate().collect();
        self.origins = RefCell::new(old.origins.into_iter().filter(|(template, _)| template.exists()).collect());
        self.memory = Some(file.into());
        self
    }
    /// Use another folder. Opened files stay open.
    pub fn switch(&mut self, root: &Path) { self.root = root.into(); self.cache.clear(); }

    fn id(rel: &str) -> Option<usize> { rel.strip_prefix('/')?.split_once('/')?.0.parse().ok() }
    fn outside(&self, rel: &str) -> Option<&Outside> { self.outside.get(&Self::id(rel)?) }
    fn outside_mut(&mut self, rel: &str) -> Result<&mut Outside> { Self::id(rel).and_then(|i| self.outside.get_mut(&i)).ok_or("This file is not open".into()) }
    fn keep(&self) -> Result<()> {
        #[derive(Serialize)]
        struct Now<'a> { opened: Vec<&'a Outside>, origins: &'a BTreeMap<PathBuf, Origin> }
        let Some(to) = &self.memory else { return Ok(()) };
        write(to, &serde_json::to_vec(&Now { opened: self.outside.values().filter(|o| o.draft.is_some()).collect(), origins: &self.origins.borrow() })?)?;
        Ok(())
    }
    /// A new template has no file of its own, whatever had this name before.
    fn fresh(&self, full: &Path) -> Result<()> { if self.origins.borrow_mut().remove(full).is_some() { self.keep()?; } Ok(()) }
    fn moved(&self, from: &Path, to: &Path) -> Result<()> {
        let mut all = self.origins.borrow_mut();
        let hit: Vec<PathBuf> = all.keys().filter(|k| k.starts_with(from)).cloned().collect();
        if hit.is_empty() { return Ok(()); }
        for k in hit { if let (Some(o), Ok(rest)) = (all.remove(&k), k.strip_prefix(from)) { all.insert(if rest.as_os_str().is_empty() { to.into() } else { to.join(rest) }, o); } }
        drop(all);
        self.keep()
    }
    /// Open a file from anywhere. One inside the library opens as the template it is.
    pub fn receive(&mut self, file: &Path) -> Result<String> {
        let file = real(file)?;
        if let Ok(inside) = file.strip_prefix(real(&self.root)?) && is_template(&file_name(&file)) { return Ok(inside.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")); }
        let key = |i: usize| format!("/{i}/{}", file_name(&file));
        if let Some((i, _)) = self.outside.iter().find(|(_, o)| o.file == file) { return Ok(key(*i)); }
        fs::read(&file)?;
        let i = self.outside.keys().last().map_or(0, |i| i + 1);
        let path = key(i);
        self.outside.insert(i, Outside { mtime: mtime(&fs::metadata(&file)?), file, draft: None });
        Ok(path)
    }
    pub fn open_outside(&mut self, rel: &str) -> Result<Opened> {
        let o = self.outside_mut(rel)?;
        if o.draft.is_none() { o.mtime = mtime(&fs::metadata(&o.file)?); }
        let at = o.mtime;
        Ok(Opened { doc: mime::to_doc(&self.mail(rel)?), mtime: at })
    }
    pub fn draft(&mut self, rel: &str, edit: &Edit) -> Result<Saved> {
        let data = mime::build(&mime::apply(self.mail(rel)?, edit));
        let o = self.outside_mut(rel)?;
        o.draft = Some(STANDARD.encode(&data));
        let at = o.mtime;
        self.keep()?;
        Ok(Saved { mtime: at, path: rel.into(), size: data.len() })
    }
    /// The file that "Save to File" writes, when there is one.
    pub fn file_of(&self, rel: &str) -> Option<PathBuf> { match self.outside(rel) { Some(o) => Some(o.file.clone()), None => self.origins.borrow().get(&self.abs(rel).ok()?).map(|o| o.file.clone()) } }
    /// Write a template to the file it came from.
    pub fn save_to_file(&mut self, rel: &str, replace: bool) -> Result<ToFile> {
        let known = match self.outside(rel) { Some(o) => Some(Origin { file: o.file.clone(), mtime: o.mtime }), None => self.origins.borrow().get(&self.abs(rel)?).cloned() };
        let Some(o) = known else { return Ok(ToFile::Missing) };
        let Ok(m) = fs::metadata(&o.file) else { return Ok(ToFile::Missing) };
        if !replace && mtime(&m) != o.mtime { return Ok(ToFile::Changed(o.file)); }
        self.save_as(rel, &o.file)?;
        Ok(ToFile::Saved(o.file))
    }
    /// Write a template to this file, and use the same file next time. Gives the path of the template from now on.
    pub fn save_as(&mut self, rel: &str, to: &Path) -> Result<String> {
        // In place, so the file keeps its permissions and tags. The app still holds the text if this stops halfway.
        fs::write(to, self.raw(rel)?)?;
        let at = mtime(&fs::metadata(to)?);
        let path = if let Some(i) = Self::id(rel) {
            self.outside.insert(i, Outside { file: to.into(), draft: None, mtime: at });
            format!("/{i}/{}", file_name(to))
        } else {
            self.origins.borrow_mut().insert(self.abs(rel)?, Origin { file: to.into(), mtime: at });
            rel.into()
        };
        self.keep()?;
        Ok(path)
    }
    pub fn close_opened(&mut self, rel: &str) -> Result<()> { self.outside_mut(rel)?; self.outside.remove(&Self::id(rel).unwrap_or_default()); self.keep() }
    /// Where a template or an opened file is on disk.
    pub fn place(&self, rel: &str) -> Result<PathBuf> { match self.outside(rel) { Some(o) => Ok(o.file.clone()), None => self.abs(rel) } }

    pub fn abs(&self, rel: &str) -> Result<PathBuf> {
        let p = Path::new(rel);
        if p.components().all(|c| matches!(c, Component::Normal(_))) { Ok(self.root.join(p)) } else { Err("Outside the library".into()) }
    }
    fn rel(&self, full: &Path) -> String { full.strip_prefix(&self.root).unwrap_or(full).components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/") }

    pub fn tree(&mut self) -> Result<Tree> {
        fs::create_dir_all(&self.root)?;
        let mut t = Tree { root: self.root.clone(), folders: vec![], templates: vec![], opened: vec![] };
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
        for (i, o) in &self.outside {
            let name = file_name(&o.file);
            let path = format!("/{i}/{name}");
            let raw = self.raw(&path).unwrap_or_default();
            t.opened.push(OpenFile { name: stem(&name).into(), file: o.file.clone(), subject: mime::parse(&raw).fields.subject, size: raw.len(), unsaved: o.draft.is_some(), path });
        }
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
        let opened: Vec<String> = paths.iter().filter(|p| self.outside(p).is_some()).cloned().collect();
        Ok(self.tree()?.templates.into_iter().map(|t| t.path).filter(|t| paths.iter().any(|p| p.is_empty() || t == p || t.strip_prefix(p.as_str()).is_some_and(|r| r.starts_with('/')))).chain(opened).collect())
    }
    pub fn raw(&self, rel: &str) -> Result<Vec<u8>> { match self.outside(rel) { Some(Outside { draft: Some(d), .. }) => Ok(STANDARD.decode(d)?), _ => Ok(fs::read(self.place(rel)?)?) } }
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
        self.fresh(&full)?;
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
        self.moved(&full, &to)?;
        Ok(self.rel(&to))
    }
    pub fn duplicate(&self, rel: &str) -> Result<String> {
        let full = self.abs(rel)?;
        let to = free(full.parent().unwrap_or(&self.root), &format!("{} copy", stem(&file_name(&full))), EXT);
        fs::write(&to, fs::read(&full)?)?;
        self.fresh(&to)?;
        Ok(self.rel(&to))
    }
    pub fn relocate(&self, rel: &str, folder: &str) -> Result<String> {
        let (full, dir) = (self.abs(rel)?, self.abs(folder)?);
        if full.parent() == Some(&dir) { return Ok(rel.into()); }
        if dir.starts_with(&full) { return Err("A folder cannot move into itself".into()); }
        let name = file_name(&full);
        let to = if full.is_file() { free(&dir, stem(&name), EXT) } else { free(&dir, &name, "") };
        fs::rename(&full, &to)?;
        self.moved(&full, &to)?;
        Ok(self.rel(&to))
    }

    /// Bring in files given as (path inside the drop, contents, place on disk when known). Folders keep their structure.
    pub fn import(&self, files: Vec<(String, Vec<u8>, Option<PathBuf>)>, folder: &str) -> Result<Imported> {
        let base = self.abs(folder)?;
        let mut tops: HashMap<String, PathBuf> = HashMap::new();
        let mut done = Imported::default();
        for (path, data, from) in files {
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
            self.fresh(&to)?;
            if let Some(file) = from { let at = mtime(&fs::metadata(&file)?); self.origins.borrow_mut().insert(to.clone(), Origin { file, mtime: at }); }
            done.added.push(self.rel(&to));
        }
        done.added.sort();
        if !done.added.is_empty() { self.keep()?; }
        Ok(done)
    }
    /// The same for files and folders on disk.
    pub fn import_paths(&self, sources: &[PathBuf], folder: &str) -> Result<Imported> {
        fn walk(p: &Path, inside: &str, root: &Path, out: &mut Vec<(String, Vec<u8>, Option<PathBuf>)>) -> Result<()> {
            let name = file_name(p);
            let path = if inside.is_empty() { name.clone() } else { format!("{inside}/{name}") };
            if p.is_dir() {
                if root.starts_with(p) { out.push((path, vec![], None)); return Ok(()); }
                let mut entries: Vec<_> = fs::read_dir(p)?.flatten().map(|e| e.path()).collect();
                entries.sort();
                for e in entries { if !file_name(&e).starts_with('.') { walk(&e, &path, root, out)?; } }
            } else { let data = if has_ext(&name, EXT) || has_ext(&name, ".eml") { fs::read(p)? } else { vec![] }; out.push((path, data, Some(real(p)?))); }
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
        assert_eq!(lib.import(vec![("../../y.eml".into(), raw.into(), None)], "").unwrap().added, ["Folder/Folder/y.emltpl"]);
    }
    #[test]
    fn an_opened_file_changes_only_when_saved() {
        let (src, data) = (dir(), dir().join("files.json"));
        let file = src.join("Hello.emltpl");
        let text = |p: &Path| String::from_utf8(fs::read(p).unwrap()).unwrap();
        fs::write(&file, "Subject: x\nX-Priority: 1\nContent-Type: text/html\n\n<p>old</p>").unwrap();
        let mut lib = Library::new(dir()).keeping(&data);
        let p = lib.receive(&file).unwrap();
        assert_eq!((p.as_str(), lib.receive(&file).unwrap().as_str()), ("/0/Hello.emltpl", "/0/Hello.emltpl"));
        assert_eq!(fs::read_dir(&lib.root).unwrap().count(), 0);
        lib.draft(&p, &edit("<p>new</p>", "y")).unwrap();
        assert!(text(&file).contains("old") && lib.mail(&p).unwrap().fields.html.contains("new") && lib.tree().unwrap().opened[0].unsaved);
        // The edit survives the app.
        let mut lib = Library::new(lib.root.clone()).keeping(&data);
        let p = lib.tree().unwrap().opened[0].path.clone();
        assert_eq!(lib.save_to_file(&p, false).unwrap(), ToFile::Saved(real(&file).unwrap()));
        assert!(text(&file).contains("new") && text(&file).contains("X-Priority: 1") && !lib.tree().unwrap().opened[0].unsaved);
        // Another app wrote the file in the meantime.
        lib.draft(&p, &edit("<p>mine</p>", "y")).unwrap();
        fs::File::options().write(true).open(&file).unwrap().set_modified(UNIX_EPOCH).unwrap();
        assert!(matches!(lib.save_to_file(&p, false).unwrap(), ToFile::Changed(_)) && text(&file).contains("new"));
        assert!(matches!(lib.save_to_file(&p, true).unwrap(), ToFile::Saved(_)) && text(&file).contains("mine"));
        // Only the library can be renamed, moved or deleted from the window.
        for r in [lib.abs(&p).is_err(), lib.rename(&p, "z").is_err(), lib.duplicate(&p).is_err(), lib.relocate(&p, "").is_err(), lib.raw("/9/Hello.emltpl").is_err()] { assert!(r); }
        lib.close_opened(&p).unwrap();
        assert!(lib.raw(&p).is_err() && lib.tree().unwrap().opened.is_empty());
        fs::copy(&file, lib.root.join("In.emltpl")).unwrap();
        assert_eq!(lib.receive(&lib.root.join("In.emltpl")).unwrap(), "In.emltpl");
        assert!(lib.receive(&src.join("missing.emltpl")).is_err());
    }
    #[test]
    fn an_imported_template_goes_back_to_its_file_only_when_asked() {
        let (src, data) = (dir(), dir().join("files.json"));
        let file = src.join("Offer.emltpl");
        let text = |p: &Path| String::from_utf8(fs::read(p).unwrap()).unwrap();
        fs::write(&file, "Subject: x\nContent-Type: text/html\n\n<p>old</p>").unwrap();
        let lib = Library::new(dir()).keeping(&data);
        lib.import_paths(&[file.clone()], "").unwrap();
        lib.save("Offer.emltpl", &edit("<p>new</p>", "y"), lib.open("Offer.emltpl").unwrap().mtime).unwrap();
        assert!(text(&file).contains("old"));
        // The link to the file follows a rename and a move, and outlives the app. A copy has none.
        lib.create_folder("", "Sub").unwrap();
        let p = lib.relocate(&lib.rename("Offer.emltpl", "Deal").unwrap(), "Sub").unwrap();
        lib.rename("Sub", "Top").unwrap();
        let (p, copy) = (p.replace("Sub", "Top"), lib.duplicate("Top/Deal.emltpl").unwrap());
        let mut lib = Library::new(lib.root.clone()).keeping(&data);
        assert_eq!((lib.save_to_file(&copy, false).unwrap(), lib.file_of(&copy)), (ToFile::Missing, None));
        assert!(matches!(lib.save_to_file(&p, false).unwrap(), ToFile::Saved(_)) && text(&file).contains("new"));
        fs::File::options().write(true).open(&file).unwrap().set_modified(UNIX_EPOCH).unwrap();
        assert!(matches!(lib.save_to_file(&p, false).unwrap(), ToFile::Changed(_)));
        fs::remove_file(&file).unwrap();
        assert_eq!(lib.save_to_file(&p, true).unwrap(), ToFile::Missing);
        assert_eq!(lib.save_as(&p, &src.join("Other.emltpl")).unwrap(), p);
        assert!(matches!(lib.save_to_file(&p, false).unwrap(), ToFile::Saved(_)) && text(&src.join("Other.emltpl")).contains("new"));
        // A new template with an old name starts without a file.
        fs::remove_file(lib.abs(&p).unwrap()).unwrap();
        assert_eq!(lib.create("Top", "Deal").unwrap(), p);
        assert_eq!(lib.file_of(&p), None);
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
